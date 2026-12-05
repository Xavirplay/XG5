// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
// Console-style haptics, on the same navigation events as the interface sounds. Strengths stay below
// 0.6, where only the controller's fine actuator runs: a crisp tick, never a rumble.
import {useEffect, useState} from 'react';
import {Controller, useNavigationEvents} from '@ps5-react/core';
import {loadList, saveList} from '../state/saved.js';

// A one-frame tick could end before the controller rendered it, so moves sometimes felt nothing.
const TICK = [0.09, 35];
const PRESS = [0.15, 30];
const BACK = [0.11, 20];
const PAGE = [0.18, 35];
const EDGE = [0.18, 25];
const NOTICE = [0.25, 140];
const PAGE_ACTIONS = new Set(['l1', 'r1', 'l2', 'r2']);
// Two short bumps read as "nothing further that way"; one would feel like a press.
const EDGE_GAP_MS = 70;

const pulse = ([strength, ms]) => Controller.vibrate(strength, ms);

// Navigation pulses are scaled by a level in percent, 0 being off. The setting lives in settings.json
// beside the language; the finished-download pulse is a notice, not navigation, and stays on either way.
export const LEVELS = [0, 25, 50, 75, 100];
const SETTINGS = 'settings.json';
// readJSON returns null when settings.json is not the right shape: treat it as the default. The
// default is 50%; Off writes 0 explicitly, so it survives a restart.
const saved = (() => { try { return loadList(SETTINGS, 'settings')?.vibration; } catch { return null; } })();
let vibrationLevel = saved === true ? 100 : LEVELS.includes(saved) ? saved : 50;
const listeners = new Set();

const navigationPulse = ([strength, ms]) => pulse([strength * vibrationLevel / 100, ms]);

/** A chosen level is felt at once, so the player can tell the steps apart while picking one. */
export function setVibrationLevel(level) {
  if (!LEVELS.includes(level)) return;
  vibrationLevel = level;
  const {vibration, ...settings} = loadList(SETTINGS, 'settings') ?? {};
  saveList(SETTINGS, 'settings', {...settings, vibration: level});
  for (const listener of listeners) listener(level);
  if (level) navigationPulse(PAGE);
}

export function useVibrationLevel() {
  const [level, setLevel] = useState(vibrationLevel);
  useEffect(() => {
    listeners.add(setLevel);
    return () => { listeners.delete(setLevel); };
  }, []);
  return level;
}

/** Call once at the root: focus moves tick, presses and page switches tap, an edge bumps twice. */
export function useInterfaceHaptics() {
  useNavigationEvents(event => {
    if (event.type === 'move') navigationPulse(TICK);
    else if (event.type === 'blocked') {
      navigationPulse(EDGE);
      setTimeout(() => navigationPulse(EDGE), EDGE_GAP_MS);
    } else if (event.type === 'press') navigationPulse(event.handled ? PRESS : EDGE);
    else if (event.handled && event.type === 'back') navigationPulse(BACK);
    else if (event.handled && PAGE_ACTIONS.has(event.action)) navigationPulse(PAGE);
    else if (event.handled) navigationPulse(PRESS);
  });
}

/** A download finished or failed, wherever the user is. */
export const pulseNotice = () => pulse(NOTICE);
