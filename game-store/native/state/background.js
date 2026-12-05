// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {FileSystem, Payloads} from '@ps5-react/core';
import {useEffect, useState} from 'react';
import {loadList, saveList} from './saved.js';

// The background downloader: a payload the app spawns with three file paths, which then downloads
// on its own — closing the app or playing a game leaves it working. The app and the daemon talk
// through plain files in the app's data folder: a queue the app writes job lines into, a status
// file the daemon rewrites twice a second, and a commands folder where one small file is one
// order. Off unless turned on in Settings; kept in settings.json as background, only while off.
const SETTINGS = 'settings.json';
const FOLDER = `${FileSystem.dataDir}/xg5/background`;
const QUEUE = `${FOLDER}/queue.txt`;
const STATUS = `${FOLDER}/status.json`;
const COMMANDS = `${FOLDER}/commands`;

let on = (() => { try { return loadList(SETTINGS, 'settings')?.background === true; } catch { return false; } })();
const listeners = new Set();

export const backgroundOn = () => on;

export function setBackground(next) {
  if (on === next) return;
  on = next;
  const {background: _old, ...settings} = loadList(SETTINGS, 'settings') ?? {};
  saveList(SETTINGS, 'settings', on ? {...settings, background: true} : settings);
  // Turning it off stops the daemon; its jobs hold their checkpoints, and a resume runs them in-app.
  if (!next) try { command('shutdown'); } catch {}
  for (const listener of listeners) listener(next);
}

export function useBackground() {
  const [value, setValue] = useState(on);
  useEffect(() => {
    listeners.add(setValue);
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

let failed = '';
let spawned = false;

/** Whether file downloads go to the daemon: the setting is on and the payload could be spawned. */
export function active() {
  if (!on) return false;
  if (spawned) return true;
  if (failed) return false;
  try {
    FileSystem.mkdir(FOLDER, {recursive: true});
    FileSystem.mkdir(COMMANDS, {recursive: true});
    // A daemon that is already running (the app reopened, or an older session's) holds the lock
    // the new spawn reaches for and the newcomer exits at once; the files reach the living one.
    Payloads.run('downloader.elf', `queue=${QUEUE} status=${STATUS} commands=${COMMANDS}`);
    spawned = true;
  } catch (error) {
    failed = error.message;
    console.log(`[background] the downloader payload did not start; downloads stay in the app: ${failed}`);
  }
  return spawned;
}

/** The spawn failure, for the settings row to show why background mode cannot run. */
export const spawnProblem = () => failed;

function command(verb, id) {
  // Job ids carry slashes ("PPSA12345/image"): the file name may not, the line inside keeps the id.
  const safe = String(id ?? '').replace(/[^a-z0-9_.-]/gi, '_');
  const name = `${COMMANDS}/${++sequence}-${verb}${safe ? `-${safe}` : ''}.cmd`;
  FileSystem.writeFile(`${name}.tmp`, `${verb}${id ? ` ${id}` : ''}\n`);
  FileSystem.rename(`${name}.tmp`, name);
}

function removeLine(id) {
  try {
    const kept = (FileSystem.readFile(QUEUE) ?? '')
      .split('\n').filter(line => line && !line.startsWith(`${id}\t`));
    FileSystem.writeFile(QUEUE, kept.length ? `${kept.join('\n')}\n` : '');
  } catch {}
}

// A delegated job gets its queue line written and a resume sent: together they cover a fresh
// daemon (the line starts the job) and a running one (the resume replays a held job) — both are
// no-ops for a job already in play. The returned task duck-types the engine's (done, subscribe,
// cancel), so the queue's execute() runs a delegated download like an in-app one.
const delegates = new Map();
let sequence = 0;
let pollTimer = null;

export function delegate({id, url, destination, expectedBytes, sha256, rangeBytes}) {
  FileSystem.appendFile(QUEUE, [id, url, destination, expectedBytes || '', sha256 || '', rangeBytes || ''].join('\t') + '\n');
  command('resume', id);
  let listener = null;
  let resolve = null, fail = null;
  const done = new Promise((ok, no) => { resolve = ok; fail = no; });
  const task = {
    done,
    subscribe(next) { listener = next; return () => { listener = null; }; },
    cancel() { command('pause', id); },                    // the queue's pause: the daemon holds the job
    remove() { command('cancel', id); removeLine(id); },   // the queue's delete: the daemon drops it
  };
  task.resolve = resolve; task.fail = fail;
  delegates.set(id, {task, getListener: () => listener, last: 0, at: 0});
  poll();
  return task;
}

// One read of the status file feeds every delegated job's listener, in the shape the queue's
// subscribe closures already draw their rows from. Polling runs only while something is delegated.
function poll() {
  if (pollTimer !== null) return;
  pollTimer = setInterval(() => {
    if (delegates.size === 0) { clearInterval(pollTimer); pollTimer = null; return; }
    let status;
    try { status = JSON.parse(FileSystem.readFile(STATUS) || '{}'); } catch { return; }
    for (const [id, entry] of [...delegates]) {
      const snapshot = status.jobs?.[id];
      if (!snapshot) continue;
      const now = Date.now();
      const speed = entry.at ? Math.max(0, (snapshot.written - entry.last) * 1000 / (now - entry.at)) : 0;
      entry.last = snapshot.written; entry.at = now;
      entry.getListener()?.({
        state: snapshot.state,
        written: snapshot.written || 0,
        completedBytes: 0,
        total: snapshot.total || undefined,
        received: snapshot.written || 0,
        bytesPerSecond: speed,
        connections: 0,
      });
      if (snapshot.state === 'completed') finish(id, null);
      else if (snapshot.state === 'failed') finish(id, snapshot.error || 'the background download failed');
      else if (snapshot.state === 'paused' || snapshot.state === 'cancelled') finish(id, 'paused');
    }
  }, 500);
}

// A finished delegation leaves the queue: completed resolves the task's done, the rest reject it
// the way an engine cancel does, so the queue's own pause and failure paths take over.
function finish(id, error) {
  const entry = delegates.get(id);
  if (!entry) return;
  delegates.delete(id);
  if (error) entry.task.fail(new Error(error));
  else entry.task.resolve();
}
