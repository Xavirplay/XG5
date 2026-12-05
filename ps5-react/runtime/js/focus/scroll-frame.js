// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
// The scrolling state behind a ScrollView: focus reveals, the eased per-frame scroll through
// NativeUI.scrollTo (patches/embeddedReact-scroll-to.patch) and `onScrollTarget`. Free of React so
// tests can drive it with a stand-in NativeUI.
import {onFrame} from '../frame.js';
import {Controller, deferImageFetches} from '../native.js';
import {anchorOffset, catchUpSpeed, revealOffset, scrollStep} from './geometry.js';

// 32 logical px of a 1280-wide layout, in screen px like the layout rectangles.
const MARGIN = 32 / 1280;
// The engine cannot animate a scroll offset, so JavaScript steps it on every presented frame (the
// host's frame callback, not a timer that drifts against the display), in whole pixels: up to 40
// logical px per 60 Hz frame, reached in four frames, then braking to stop on the target. A held
// key scrolls at that one steady speed, which also bounds the strip the engine rasterizes per frame.
const MAX_LOGICAL_PX_PER_FRAME = 40;
const ACCEL_LOGICAL_PX = 12;
const BRAKE_LOGICAL_PX = 4;
const FRAME_MS = 1000 / 60;
// The right stick, as a browser's wheel: a nudge scrolls, more of it scrolls faster, and the speed
// follows the stick smoothly rather than jumping. Deadzone keeps a resting stick from creeping.
const STICK_MAX_LOGICAL_PX_PER_FRAME = 26;
const STICK_DEADZONE = 0.18;
const STICK_SMOOTHING = 0.25;
// A wheel tick over a page is about a tenth of the viewport; a full stick crosses this much per frame.
const STICK_VIEWPORT_FRACTION = 0.55;
// Images wait while the view moves and this long after it stops, like a browser's lazy loading: art
// that only flies past is never fetched; what the view stops on (with the rows the list mounts ahead)
// starts then. Cached art still draws during the scroll.
const IMAGE_DEFER_MS = 150;

function assignRef(ref, value) {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

/**
 * The right stick's vertical lean this frame, -1..1, past a deadzone so a resting stick never creeps,
 * and squared with its sign kept as the engine's own scroll areas do: a small tilt creeps, a full one
 * runs. 0 while no controller reports one (the desktop preview's keyboard). Positive `rightY` is the
 * stick pushed down, which moves the page toward its end. The left stick is the platform's focus
 * stick and stays out of this.
 */
function stickLean() {
  let value;
  try { value = Controller.getState()?.rightY ?? 0; } catch { return 0; }
  const magnitude = Math.abs(value);
  if (magnitude <= STICK_DEADZONE) return 0;
  const lean = (magnitude - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  return Math.sign(value) * lean * lean;
}

// One frame loop for every view wanting the stick, not one poller each: a page keeps the views of
// the screens it left mounted, and only the one with the newest handle may move.
const stickFrames = new Set();
let stickLoop = null;
let stickClock = 0;

/** The view the stick scrolls now: the most recently laid out one still holding a handle. */
const stickTarget = () => {
  let newest = null;
  for (const frame of stickFrames) {
    if (frame.handle == null || !frame.viewport || !frame.stickScroll) continue;
    if (!newest || frame.stickSince > newest.stickSince) newest = frame;
  }
  return newest;
};

function stopStickLoop() {
  stickLoop?.();
  stickLoop = null;
}

function runStickLoop() {
  // The loop runs for as long as views want the stick, not only while they are moving: a resting
  // stick is the common case, and a loop that stopped at rest never saw the next push. Views that
  // lost their handle or viewport are dropped, so an unmounted screen ends the loop by itself.
  for (const frame of [...stickFrames]) {
    if (frame.handle == null || !frame.viewport || !frame.stickScroll) stickFrames.delete(frame);
  }
  if (!stickFrames.size) { stopStickLoop(); return; }
  stickTarget()?.stepStick();
}

/** @param {import('./manager.js').Frame | null} parent */
export function createFrame(parent) {
  const frame = {
    parent, x: 0, y: 0, props: {}, forwardedRef: null, handle: null, viewport: null, timer: null, target: null,
    speed: [0, 0], position: [0, 0], listeners: new Set(), stickScroll: true, stickSpeed: 0, stickSince: 0,
    /**
     * @param {import('./geometry.js').Rect} rect pre-scroll, like `viewport`
     * @param {import('./geometry.js').Rect | null} anchor its `scrollAnchor` ancestor in this frame, aligned
     *   on a vertical frame's y axis; the x axis and horizontal frames always move the least
     */
    reveal(rect, anchor) {
      const {viewport, handle} = frame;
      if (!viewport || handle == null) return;
      const [fromX, fromY, maxX, maxY] = NativeUI.scrollTo(handle, NaN, NaN);
      const margin = Math.round(screen.width * MARGIN);
      const x = revealOffset(frame.x, rect.x - viewport.x, rect.width, viewport.width, maxX, margin);
      const y = anchor && !frame.props.horizontal
        ? anchorOffset(frame.y, rect.y - viewport.y, rect.height, anchor.y - viewport.y, viewport.height, maxY, margin)
        : revealOffset(frame.y, rect.y - viewport.y, rect.height, viewport.height, maxY, margin);
      if (x === frame.x && y === frame.y) return;
      frame.x = x;
      frame.y = y;
      frame.animate(fromX, fromY, x, y);
      frame.notify();
      frame.props.onScrollTarget?.({x, y});
    },
    // A new target while scrolling only moves the target; the steps carry on at the current speed.
    animate(fromX, fromY, toX, toY) {
      frame.target = [Math.round(toX), Math.round(toY)];
      if (frame.timer !== null) return;
      const scale = screen.width / 1280;
      const [maxSpeed, accel, brake] = [MAX_LOGICAL_PX_PER_FRAME, ACCEL_LOGICAL_PX, BRAKE_LOGICAL_PX]
        .map(logical => Math.max(1, Math.round(logical * scale)));
      frame.position = [Math.round(fromX), Math.round(fromY)];
      frame.speed = [0, 0];
      frame.timer = onFrame(elapsedMs => {
        let [x, y] = frame.position;
        // A late frame advances the vblanks it covered, at most two, so a hitch is not followed by a jump.
        for (let n = Math.min(2, Math.max(1, Math.round(elapsedMs / FRAME_MS))); n > 0; n--) {
          let speedX, speedY;
          const capX = catchUpSpeed(frame.target[0] - x, frame.viewport.width, maxSpeed);
          const capY = catchUpSpeed(frame.target[1] - y, frame.viewport.height, maxSpeed);
          [x, speedX] = scrollStep(x, frame.speed[0], frame.target[0], capX, accel, brake);
          [y, speedY] = scrollStep(y, frame.speed[1], frame.target[1], capY, accel, brake);
          frame.speed = [speedX, speedY];
        }
        const [atX, atY] = NativeUI.scrollTo(frame.handle, x, y);
        deferImageFetches(IMAGE_DEFER_MS);
        // The engine stores offsets as floats. Far from the request means clamped by a content size that
        // changed since the target was chosen: settle where it stopped.
        if (Math.abs(atX - x) > 0.5) frame.target[0] = x = Math.round(atX);
        if (Math.abs(atY - y) > 0.5) frame.target[1] = y = Math.round(atY);
        frame.position = [x, y];
        if (x !== frame.target[0] || y !== frame.target[1]) return;
        frame.stop();
        const clamped = x !== frame.x || y !== frame.y;
        frame.x = x;
        frame.y = y;
        frame.notify();
        if (clamped) frame.props.onScrollTarget?.({x, y});
      });
    },
    /**
     * Free scrolling with the right stick, while this view is on screen. Its speed eases toward what
     * the stick asks for, so a flick is smooth and letting go coasts to a stop; the offset is set
     * directly, so focus stays where it is — as a browser's wheel leaves the cursor alone. A view
     * whose content fits has nowhere to go, and the stick does nothing there.
     */
    stick() {
      // A view that keeps the stick off (a rail the D-pad scrolls sideways) is not registered, so
      // turning it off after layout takes effect as well.
      if (!frame.stickScroll || frame.handle == null) { stickFrames.delete(frame); return; }
      stickFrames.add(frame);
      stickLoop ??= onFrame(runStickLoop);
    },
    /** One frame of stick scrolling, run by the shared loop on whichever view it picks. */
    stepStick() {
      const {viewport, handle} = frame;
      if (!frame.stickScroll || handle == null || !viewport) { stickFrames.delete(frame); return; }
      const scale = screen.width / 1280;
      const lean = stickLean();
      const ceiling = Math.min(Math.round(STICK_MAX_LOGICAL_PX_PER_FRAME * scale),
        Math.round(viewport.height * STICK_VIEWPORT_FRACTION));
      // A wheel keeps its pace while the stick is held; letting go eases to rest rather than
      // cutting the scroll dead mid-screen.
      const wanted = Math.round(lean * ceiling);
      frame.stickSpeed = wanted ? frame.stickSpeed + (wanted - frame.stickSpeed) * STICK_SMOOTHING
        : frame.stickSpeed * (1 - STICK_SMOOTHING);
      // At rest the frame stays registered: the next push must be seen by a loop that is still running.
      if (Math.abs(frame.stickSpeed) < 0.5 && !wanted) { frame.stickSpeed = 0; return; }
      // Moving by hand ends a focus scroll still easing, so the two do not fight over the offset.
      if (frame.timer !== null) frame.stop();
      const [, atY, , maxY] = NativeUI.scrollTo(handle, NaN, NaN);
      const y = Math.max(0, Math.min(maxY, atY + Math.round(frame.stickSpeed)));
      if (y === atY) return;
      NativeUI.scrollTo(handle, NaN, y);
      frame.y = y;
      frame.notify();
      frame.props.onScrollTarget?.({x: frame.x, y});
      deferImageFetches(IMAGE_DEFER_MS);
    },
    stopStick() {
      stickFrames.delete(frame);
      frame.stickSpeed = 0;
    },
    /**
     * The content moved up by `dy` (a VirtualList dropping rows above the viewport, or down for a
     * negative `dy`): scrolls by the same amount so nothing moves on screen, mid-animation included.
     */
    shift(dy) {
      const [, atY] = NativeUI.scrollTo(frame.handle, NaN, NaN);
      NativeUI.scrollTo(frame.handle, NaN, atY - dy);
      frame.y -= dy;
      if (frame.timer === null) return;
      frame.position[1] -= dy;
      frame.target[1] -= dy;
    },
    // Viewport or offset changed; while animating, y is the target, so listeners see where it is going.
    notify() {
      for (const listener of frame.listeners) listener();
    },
    stop() {
      frame.timer?.();
      frame.timer = null;
    },
    onLayout(event) {
      frame.viewport = event.layout;
      // The newest layout is the view on screen, so the stick scrolls this one and not a page the app
      // left mounted behind it. Started here rather than when props arrive: a focused element that
      // mounts later moves its own view into sight, and a view that scrolled itself would fight that.
      frame.stickSince = stickClock++;
      frame.stick();
      frame.notify();
      frame.props.onLayout?.(event);
    },
    // While focus scrolling animates, x/y already hold its target; touch scrolling updates them live.
    onScroll(event) {
      if (frame.timer === null) {
        frame.x = event.scrollX;
        frame.y = event.scrollY;
        frame.notify();
      }
      frame.props.onScroll?.(event);
    },
    ref(handle) {
      // Only the view holding the handle moves: a page left behind keeps its component, and its
      // loop must not scroll a native handle the tree no longer draws.
      if (handle == null) { frame.stopStick(); frame.handle = null; }
      frame.handle = handle;
      assignRef(frame.forwardedRef, handle);
    },
  };
  return frame;
}
