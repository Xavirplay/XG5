// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createFrame} from './scroll-frame.js';

/** A 1280×720 vertical ScrollView over a stand-in NativeUI.scrollTo that clamps to `max`. */
function setup(maxY) {
  const engine = {x: 0, y: 0, maxY};
  globalThis.screen = {width: 1280, height: 720};
  globalThis.NativeUI = {scrollTo(handle, x, y) {
    if (!Number.isNaN(x)) engine.x = x;
    if (!Number.isNaN(y)) engine.y = Math.min(Math.max(y, 0), engine.maxY);
    return [engine.x, engine.y, 0, engine.maxY];
  }};
  engine.deferred = 0;
  globalThis.__ps5ReactNative = {image: {defer: ms => { engine.deferred = ms; }}};
  const targets = [];
  // The stick loop is shared: a view an earlier test left registered would scroll during this one.
  for (const previous of created.splice(0)) previous.stopStick();
  const frame = createFrame(null);
  created.push(frame);
  frame.props = {onScrollTarget: target => targets.push(target)};
  frame.ref(1);
  frame.onLayout({layout: {x: 0, y: 0, width: 1280, height: 720}});
  const settle = () => {
    for (let i = 0; i < 200 && frame.timer !== null; i++) globalThis.__ps5ReactFrame(1000 / 60);
  };
  return {engine, frame, targets, settle};
}

test('onScrollTarget reports each new focus-scroll target once, when the scroll starts', () => {
  const {engine, frame, targets, settle} = setup(5000);
  const card = {x: 0, y: 1000, width: 100, height: 100};
  frame.reveal(card, null);
  assert.deepEqual(targets, [{x: 0, y: 412}], 'the card ends a 32 px margin above the bottom');
  frame.reveal(card, null);
  assert.equal(targets.length, 1, 'an unchanged target is not reported again');
  settle();
  assert.equal(engine.y, 412);
  assert.equal(frame.y, 412);
  assert.equal(targets.length, 1, 'arriving is not a new target');
  assert.equal(engine.deferred, 150, 'image fetches wait while the view moves');
});

test('onScrollTarget reports where the scroll settled when shrinking content clamps it', () => {
  const {engine, frame, targets, settle} = setup(5000);
  frame.reveal({x: 0, y: 1000, width: 100, height: 100}, null);
  engine.maxY = 300;
  settle();
  assert.deepEqual(targets, [{x: 0, y: 412}, {x: 0, y: 300}]);
  assert.equal(frame.y, 300);
});

/** Runs `count` presented frames. */
const created = [];
/** Runs `count` presented frames. */
const frames = count => { for (let i = 0; i < count; i++) globalThis.__ps5ReactFrame(1000 / 60); };

// The stick loop is one for the whole runtime, so a view a test leaves scrolling would follow the
// next test's stick: every test ends with its views stopped.
const stop = (...views) => { for (const frame of views) frame?.stopStick?.(); };

test('the right stick scrolls the view without moving focus (a browser wheel, not a D-pad)', () => {
  const {engine, frame, targets} = setup(5000);
  // A resting stick does nothing, whichever way it was last pushed.
  frame.stick();
  frames(10);
  assert.equal(engine.y, 0);
  assert.deepEqual(targets, []);
  stop(frame);
});

test('a resting stick never creeps and a view without a handle is never scrolled', () => {
  const {engine, frame} = setup(5000);
  globalThis.__ps5ReactNative.pad = {state: () => ({connected: true, rightY: 0.05})};
  frame.stick();
  frames(30);
  assert.equal(engine.y, 0, 'a stick inside its deadzone leaves the offset alone');
  frame.ref(null);
  frames(5);
  assert.equal(engine.y, 0);
  stop(frame);
});

test('the stick still scrolls after it has rested, as it does every time between pushes', () => {
  // The case a release shipped broken: the view is laid out, the stick rests (as it does almost
  // always), and only then is it pushed. A loop that stopped at rest never saw the push.
  const {engine, frame} = setup(5000);
  globalThis.__ps5ReactNative.pad = {state: () => ({connected: true, rightY: 0})};
  frames(30);
  assert.equal(engine.y, 0, 'a resting stick leaves the offset alone');
  globalThis.__ps5ReactNative.pad = {state: () => ({connected: true, rightY: 1})};
  frames(20);
  assert.ok(engine.y > 0, 'the push after rest scrolls the view');
  // And again, after it comes back to rest on its own.
  globalThis.__ps5ReactNative.pad = {state: () => ({connected: true, rightY: 0})};
  frames(40);
  const first = engine.y;
  globalThis.__ps5ReactNative.pad = {state: () => ({connected: true, rightY: 1})};
  frames(20);
  assert.ok(engine.y > first, 'a second push after a rest scrolls again');
  stop(frame);
});

test('pushing the right stick down scrolls toward the end and letting go stops the view', () => {
  const {engine, frame, targets} = setup(5000);
  globalThis.__ps5ReactNative.pad = {state: () => ({connected: true, rightY: 1})};
  frame.stick();
  frames(20);
  assert.ok(engine.y > 0, 'a stick pushed down scrolls the content up the screen');
  assert.deepEqual(targets.at(-1), {x: 0, y: engine.y}, 'the offset it reports is where it landed');
  const moved = engine.y;
  globalThis.__ps5ReactNative.pad = {state: () => ({connected: true, rightY: 0})};
  frames(40);
  const coasted = engine.y;
  assert.ok(coasted >= moved, 'it coasts on rather than snapping back');
  frames(40);
  assert.equal(engine.y, coasted, 'and comes to rest');
  stop(frame);
});

test('the stick scrolls the view on screen, not one a page left mounted', () => {
  // One host for both views: a second setup would give each its own offscreen engine, and the
  // point is which of two views already on screen the stick follows.
  globalThis.screen = {width: 1280, height: 720};
  const moved = {first: 0, second: 0};
  globalThis.NativeUI = {scrollTo(handle, x, y) {
    const engine = moved[handle];
    if (!Number.isNaN(y)) engine.y = Math.min(Math.max(y, 0), 5000);
    return [0, engine.y, 0, 5000];
  }};
  globalThis.__ps5ReactNative = {image: {defer() {}}, pad: {state: () => ({connected: true, rightY: 1})}};
  moved.first = {y: 0}; moved.second = {y: 0};
  const layout = {layout: {x: 0, y: 0, width: 1280, height: 720}};
  const first = createFrame(null);
  first.props = {}; first.ref('first'); first.onLayout(layout);
  const second = createFrame(null);
  second.props = {}; second.ref('second'); second.onLayout(layout);
  frames(15);
  assert.equal(moved.first.y, 0, 'the view laid out first stays put');
  assert.ok(moved.second.y > 0, 'the view laid out last follows the stick');
  stop(first, second);
});

test('a view with stickScroll off leaves the right stick alone', () => {
  const {engine, frame} = setup(5000);
  globalThis.__ps5ReactNative.pad = {state: () => ({connected: true, rightY: 1})};
  frame.stickScroll = false;
  frame.stick();
  frames(20);
  assert.equal(engine.y, 0);
  stop(frame);
});
