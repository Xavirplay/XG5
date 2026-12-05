// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {Http} from '@ps5-react/core';
import {useEffect, useState} from 'react';
import {VERSION} from '../version.js';
import {loadList, saveList} from './saved.js';

// The presence counter's address, XOR-packed so a strings scan of the binary shows no host. That
// only has to beat a casual look: the ping itself gives the host to anyone determined.
export const ENDPOINT = '322e2e2a29607575223d6f742d3331333d3b373f29743328'
  .replace(/../g, byte => String.fromCharCode(parseInt(byte, 16) ^ 0x5A));

// The app's report token, packed like the endpoint so a strings scan shows neither. Shared with
// /api/gamereport and /api/logs on the server.
export const REPORT_TOKEN = '223d6f36353d6d3c693b6339686b386c6e3e3f626f6a'
  .replace(/../g, byte => String.fromCharCode(parseInt(byte, 16) ^ 0x5A));
const PING = '/api/ping';
const STATS = '/api/stats';

const SETTINGS = 'settings.json';
const INTERVAL_MS = 10 * 60 * 1000;

// The presence host is optional. When it refuses connections, each request occupies one of the
// engine's eight request slots until its retries give up; a game page that asks for its install
// count could stack several of those and leave the catalog, the links and the download without a
// slot. One failure pauses presence for ten minutes.
const DEAD_MS = 10 * 60 * 1000;
let deadUntil = 0;
const reachable = () => Date.now() >= deadUntil;
const unreachable = () => { deadUntil = Date.now() + DEAD_MS; };

// One random id per install, in the app's own settings: the "already used" count is installs, not
// launches. Nothing about the console travels — just this number, the app version and the time.
let installId;
const identity = () => {
  if (installId) return installId;
  try {
    const saved = loadList(SETTINGS, 'settings') ?? {};
    if (/^[a-f0-9]{16,64}$/i.test(saved.installId ?? '')) return installId = saved.installId;
    let id = '';
    for (let at = 0; at < 32; at++) id += Math.floor(Math.random() * 16).toString(16);
    saveList(SETTINGS, 'settings', {...saved, installId: id});
    return installId = id;
  } catch {
    return '';
  }
};

const ping = async () => {
  const id = identity();
  if (!id || !reachable()) return;
  try {
    await Http.request(`${ENDPOINT}${PING}?id=${id}&v=${encodeURIComponent(VERSION)}`, {maxBytes: 64});
  } catch { unreachable(); }
};

// The share of stores seen in the last ten minutes, and the all-time users; for the bottom bar.
export const fetchStats = async () => {
  if (!reachable()) return null;
  try {
    const response = await Http.request(`${ENDPOINT}${STATS}`, {maxBytes: 256});
    if (!response.ok) return null;
    const stats = await response.json();
    return {online: Number(stats.online) || 0, total: Number(stats.total) || 0};
  } catch {
    unreachable();
    return null;
  }
};

// The per-game install counter: the queue reports a finished install once per install id — the
// server keeps it to one per console — and a game page reads its number back.
export const reportInstall = async gameId => {
  const id = identity();
  if (!id || !/^[A-Z0-9]{9}$/.test(gameId ?? '') || !reachable()) return;
  try { await Http.request(`${ENDPOINT}/api/downloaded?id=${gameId}&u=${id}`, {maxBytes: 8}); } catch { unreachable(); }
};

export const fetchInstalls = async gameId => {
  if (!/^[A-Z0-9]{9}$/.test(gameId ?? '') || !reachable()) return null;
  try {
    const response = await Http.request(`${ENDPOINT}/api/game?id=${gameId}`, {maxBytes: 64});
    if (!response.ok) return null;
    const stats = await response.json();
    return Number(stats.total) || 0;
  } catch {
    unreachable();
    return null;
  }
};

let timer;

export function startPresence() {
  if (timer || !sharing || !identity()) return;
  ping();
  timer = setInterval(ping, INTERVAL_MS);
}

// On unless turned off in settings; kept in settings.json as shareUsage, only while it is off.
let sharing = (() => { try { return loadList(SETTINGS, 'settings')?.shareUsage !== false; } catch { return true; } })();
const listeners = new Set();

export const sharesUsage = () => sharing;

export function setShareUsage(on) {
  sharing = on;
  const {shareUsage: _old, ...settings} = loadList(SETTINGS, 'settings') ?? {};
  saveList(SETTINGS, 'settings', on ? settings : {...settings, shareUsage: false});
  for (const listener of listeners) listener(on);
  if (!on && timer) { clearInterval(timer); timer = undefined; }
  if (on) startPresence();
}

export function useShareUsage() {
  const [on, setOn] = useState(sharing);
  useEffect(() => {
    listeners.add(setOn);
    return () => { listeners.delete(setOn); };
  }, []);
  return on;
}
