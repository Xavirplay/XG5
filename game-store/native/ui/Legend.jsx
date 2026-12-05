// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {memo, useEffect, useState} from 'react';
import {View, Text} from '@ps5-react/core';
import {useT} from '../i18n/index.js';
import {fetchStats} from '../state/presence.js';
import {ButtonHints} from './ButtonHints.jsx';

/** The hints most screens share, for `useHints` lists; labels are message keys. */
export const HINT = {
  select: {button: 'cross', label: 'hints.select'},
  reload: {button: 'l3', label: 'hints.reload'},
  back: {button: 'circle', label: 'hints.back'},
  top: {button: 'circle', label: 'hints.top'},
  clear: {button: 'l2', label: 'hints.clear'},
  favorite: {button: 'square', label: 'hints.favorite'},
  sections: {button: 'l1r1', label: 'hints.sections'},
  close: {button: 'circle', label: 'hints.close'},
};
const HINTS = {
  browse: [HINT.select, HINT.reload, HINT.top, HINT.sections],
  game: [HINT.select, HINT.back, HINT.favorite, HINT.sections],
  search: [HINT.select, HINT.favorite, HINT.clear, HINT.back, HINT.sections],
};

// The counter on the bar's open side. Online drifts on a five-minute beat; the all-time total is a
// launch number that only moves again an hour later. A press of R3 never touches these.
const ONLINE_MS = 5 * 60 * 1000;
const TOTAL_MS = 60 * 60 * 1000;
function Presence() {
  const t = useT();
  const [stats, setStats] = useState(null);
  useEffect(() => {
    let live = true;
    let total = null;
    let totalAt = 0;
    const load = async () => {
      const next = await fetchStats();
      if (!live || !next) return;
      if (total == null || Date.now() - totalAt >= TOTAL_MS) { total = next.total; totalAt = Date.now(); }
      setStats({online: next.online, total});
    };
    load();
    const timer = setInterval(load, ONLINE_MS);
    return () => { live = false; clearInterval(timer); };
  }, []);
  if (!stats) return null;
  return (
    <View className="flex-row items-center gap-2">
      <View className="h-2 w-2 rounded-full" style={{backgroundColor: '#3fb950'}} />
      <Text className="font-sans text-sm text-subtle">{t('browse.presence', stats)}</Text>
    </View>
  );
}

// Outside React state, so registering re-renders only the legend.
const registered = [];
const listeners = new Set();
const notify = () => listeners.forEach(listener => listener(registered.at(-1)?.hints ?? null));

/**
 * Shows `hints` (ButtonHints' `[{button, label}]`, a module constant) in the global legend while
 * the caller is mounted and `hints` is not null, in place of the screen's own; the newest caller
 * wins. Pass null when the context ends, e.g. `useHints(focused ? GALLERY_HINTS : null)`.
 */
export function useHints(hints) {
  useEffect(() => {
    if (!hints) return undefined;
    const entry = {hints};
    registered.push(entry);
    notify();
    return () => {
      registered.splice(registered.indexOf(entry), 1);
      notify();
    };
  }, [hints]);
}

const Hints = memo(ButtonHints);

/** The controller legend along the bottom of a screen; Downloads draws its own, with row actions. */
export function Legend({screen}) {
  const [hints, setHints] = useState(() => registered.at(-1)?.hints ?? null);
  useEffect(() => {
    listeners.add(setHints);
    // A screen mounting with the legend registers before this listener exists.
    setHints(registered.at(-1)?.hints ?? null);
    return () => listeners.delete(setHints);
  }, []);
  if (!HINTS[screen]) return null;
  return (
    <View className="absolute inset-x-0 bottom-0 flex-row items-center justify-between">
      <View className="min-w-0 flex-1 flex-row items-center gap-4 px-8">
        <View className="w-[260px]"><Presence /></View>
      </View>
      <Hints hints={hints ?? HINTS[screen]} />
    </View>
  );
}
