// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useEffect, useState} from 'react';
import {Time} from '@ps5-react/core';
import {loadList, saveList} from './saved.js';

// The scheduled downloader: crossing the chosen start minute resumes the queue's paused jobs;
// crossing the stop minute pauses whatever runs. Both fire once per crossing — edits to the times
// never start or stop anything, and a manual pause mid-window is not fought with. Times are the
// console's local clock: QuickJS here has no Date object, so the host answers the timezone offset
// and everything runs on Date.now().
const SETTINGS = 'settings.json';

const saved = (() => { try { return loadList(SETTINGS, 'settings').scheduler ?? {}; } catch { return {}; } })();
const validTime = text => typeof text === 'string' && /^([01]\d|2[0-4]):[0-5]\d$/.test(text);

let config = {
  enabled: saved.enabled === true,
  start: validTime(saved.start) ? saved.start : '00:00',
  stop: validTime(saved.stop) ? saved.stop : '06:00',
};
let lastMinute = null, queue = null, timer = null;
const listeners = new Set();

// A typed time as 'HH:MM', or null when four digits do not make a real 24-hour time.
export const typedTime = digits => {
  if (typeof digits !== 'string' || !/^\d{4}$/.test(digits)) return null;
  const hour = Number(digits.slice(0, 2)), minute = Number(digits.slice(2));
  return hour > 23 || minute > 59 ? null : `${digits.slice(0, 2)}:${digits.slice(2)}`;
};

const minutes = text => { const [hour, minute] = text.split(':').map(Number); return hour * 60 + minute; };
const nowLocalMinutes = () => {
  let offset = 0;
  try { offset = Time.localOffset(); } catch { offset = 0; }
  return (Math.floor(Date.now() / 60000) + offset) % 1440;
};

function persist() {
  const {scheduler: _old, ...settings} = loadList(SETTINGS, 'settings') ?? {};
  saveList(SETTINGS, 'settings', {...settings, scheduler: config});
}

/** Whether `nowMinutes` falls in the start–stop window; a window may cross midnight. */
const inside = nowMinutes => {
  const from = minutes(config.start), to = minutes(config.stop);
  if (from === to) return false;
  return from < to ? nowMinutes >= from && nowMinutes < to : nowMinutes >= from || nowMinutes < to;
};

/**
 * Changes the schedule. A time edit never starts or stops anything — only the switch does, and then
 * it acts at once like the old picker did. Clock crossings handle the rest.
 */
export function setScheduler(patch) {
  const wasEnabled = config.enabled;
  config = {...config, ...patch};
  persist();
  console.log(`[scheduler] ${config.enabled ? 'on' : 'off'} ${config.start}-${config.stop}`);
  for (const listener of listeners) listener(config);
  if (!queue || wasEnabled === config.enabled) return;
  if (config.enabled && inside(nowLocalMinutes())) resumePaused();
  else if (!config.enabled) pauseRuns();
}

export function useScheduler() {
  const [value, setValue] = useState(config);
  useEffect(() => {
    listeners.add(setValue);
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

const resumePaused = () => {
  for (const job of queue.snapshot()) if (job.state === 'paused') queue.resume(job.id);
};

// Extraction and installs are left alone: pausing those mid-way wastes the work already done.
const STOP_STATES = ['queued', 'resolving', 'connecting', 'downloading', 'verifying'];
const pauseRuns = () => {
  for (const job of queue.snapshot()) if (STOP_STATES.includes(job.state)) queue.pause(job.id);
};

/** Whether the minute `edge` was crossed moving from `prev` to `now` (midnight-safe). */
export const crossed = (prev, now, edge) =>
  prev == null || prev === now ? false
    : now > prev ? prev < edge && edge <= now
    : edge > prev || edge <= now;

/** The clock's step (and the test hook): fires once per edge crossing. */
export function check(nowMinutes = nowLocalMinutes()) {
  if (!queue) return;
  if (!config.enabled) { lastMinute = null; return; }
  const prev = lastMinute;
  lastMinute = nowMinutes;
  if (prev == null || prev === nowMinutes) return;
  if (crossed(prev, nowMinutes, minutes(config.start))) {
    console.log('[scheduler] window opened: resuming paused downloads');
    resumePaused();
  }
  if (crossed(prev, nowMinutes, minutes(config.stop))) {
    console.log('[scheduler] window closed: pausing downloads');
    pauseRuns();
  }
}

/** Hands the scheduler the queue and starts its clock; called once at launch. */
export function startScheduler(queueInstance, nowMinutes) {
  queue = queueInstance;
  if (timer) return;
  const minutesNow = nowMinutes ?? nowLocalMinutes();
  check(minutesNow);
  let offset = 0;
  try { offset = Time.localOffset(); } catch { offset = 0; }
  console.log(`[scheduler] started, ${config.enabled ? `on ${config.start}-${config.stop}` : 'off'}, clock +${offset} min`);
  // A launch already inside the window has no crossing to catch: the schedule is running now.
  if (config.enabled && inside(minutesNow)) {
    console.log('[scheduler] inside its window: resuming paused downloads');
    resumePaused();
  }
  timer = setInterval(() => check(), 30 * 1000);
}

/** Stops the clock; the test process's exit and any future teardown use it. */
export function stopScheduler() {
  clearInterval(timer); timer = null; queue = null; lastMinute = null;
}
