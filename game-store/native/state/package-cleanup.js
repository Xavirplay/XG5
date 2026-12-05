// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useEffect, useState} from 'react';
import {loadList, saveList} from './saved.js';

// A PKG deleted once the console has installed it: a 30 GB game no longer takes 60 GB until the file
// is deleted by hand. On unless turned off in settings; kept in settings.json as keepPackages, only
// while it is off.
const SETTINGS = 'settings.json';
// readJSON returns null when settings.json is not the right shape: treat it as the default.
let keep = (() => { try { return loadList(SETTINGS, 'settings')?.keepPackages === true; } catch { return false; } })();
const listeners = new Set();

export const deletesPackages = () => !keep;

export function setDeletePackages(on) {
  keep = !on;
  const {keepPackages: _old, ...settings} = loadList(SETTINGS, 'settings') ?? {};
  saveList(SETTINGS, 'settings', keep ? {...settings, keepPackages: true} : settings);
  for (const listener of listeners) listener(!keep);
}

export function useDeletePackages() {
  const [on, setOn] = useState(!keep);
  useEffect(() => {
    listeners.add(setOn);
    return () => { listeners.delete(setOn); };
  }, []);
  return on;
}
