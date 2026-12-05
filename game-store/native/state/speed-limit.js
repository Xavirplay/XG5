// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useEffect, useState} from 'react';
import {Downloads} from '@ps5-react/core';
import {loadList, saveList} from './saved.js';

// A cap on what game downloads take from the connection, in MB/s as the app shows speeds
// (formatSpeed's MB is 1024**2 bytes); 0 is no cap. Kept in settings.json and handed to the engine at
// launch and on every change, running downloads included. App updates are enqueued unlimited.
export const LIMITS = [0, 25, 10, 5];
const SETTINGS = 'settings.json';
// readJSON returns null when settings.json is not the right shape: treat it as the default.
const saved = (() => { try { return loadList(SETTINGS, 'settings').speedLimit ?? 0; } catch { return 0; } })();
let speedLimit = LIMITS.includes(saved) ? saved : 0;
const listeners = new Set();

function apply() {
  try {
    // A runtime built before the call existed leaves the engine uncapped rather than failing Settings.
    if (typeof Downloads.setRateLimit !== 'function') return;
    Downloads.setRateLimit(speedLimit * 1024**2);
  } catch (error) { console.log('[speed-limit] not applied:', error.message); }
}

export function setSpeedLimit(limit) {
  if (!LIMITS.includes(limit)) return;
  speedLimit = limit;
  const {speedLimit: _old, ...settings} = loadList(SETTINGS, 'settings') ?? {};
  saveList(SETTINGS, 'settings', limit ? {...settings, speedLimit: limit} : settings);
  apply();
  for (const listener of listeners) listener(limit);
}

export function useSpeedLimit() {
  const [limit, setLimit] = useState(speedLimit);
  useEffect(() => {
    listeners.add(setLimit);
    return () => { listeners.delete(setLimit); };
  }, []);
  return limit;
}

/** Applies the saved cap at launch, so a running download respects it before Settings is opened. */
export {apply as applySpeedLimit};
