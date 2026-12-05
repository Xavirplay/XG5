// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useEffect, useState} from 'react';
import {FileSystem} from '@ps5-react/core';
import {getGame, warmGame} from './catalog.js';
import {downloadQueue, storageRoots} from './downloads.js';
import {isRecord, readJSON} from './read-json.js';
import {downloadsOn} from './paths.js';

// A shutdown can eat the queue's state file while the downloaded volumes sit on disk. Each set leaves
// a job.json marker beside its volumes, so the Downloads page can find those orphans and offer one
// press to restore: the release is fetched again, the job re-enqueued on its original drive, and the
// engine adopts the finished volumes and resumes the interrupted one from its checkpoint.

const MARKER = 'job.json';
let orphans = [];
const listeners = new Set();

const emit = () => { for (const listener of listeners) listener(orphans); };

/** Scans every drive's sets folder for markers whose job the queue no longer knows. */
export function scanRecoverable(deps = {}) {
  let fs = FileSystem, roots = storageRoots(), gameOf = getGame, queue = null;
  try { queue = deps.queue || downloadQueue(); } catch { /* no queue: nothing to restore into */ }
  if (deps.fs) fs = deps.fs;
  if (deps.roots) roots = deps.roots;
  if (deps.gameOf) gameOf = deps.gameOf;
  let jobs = [];
  try { jobs = queue ? queue.snapshot() : []; } catch { jobs = []; }
  const owned = new Set(jobs.map(job => job.id));
  const found = [];
  for (const root of roots) {
    let entries = [];
    try { entries = fs.readDir(`${downloadsOn(root)}/sets`); } catch { continue; }
    for (const entry of entries.filter(item => item.isDirectory)) {
      const folder = `${root}/downloads/sets/${entry.name}`;
      const marker = readJSON(fs, `${folder}/${MARKER}`, null, isRecord,
        message => console.log(`recovery: ${message}`));
      if (!marker || !marker.gameId || !marker.releaseId) continue;
      if (owned.has(`${marker.gameId}/${marker.releaseId}`)) continue;
      const game = gameOf(marker.gameId);
      found.push({gameId: marker.gameId, releaseId: marker.releaseId, root,
        title: marker.title || game?.title || marker.gameId});
    }
  }
  orphans = found;
  emit();
}

/** Fetches the set's release again and re-enqueues it on its original drive; the volumes adopt. */
export async function restore(orphan, deps = {}) {
  const warm = deps.warm || warmGame, gameOf = deps.gameOf || getGame;
  let enqueue = deps.enqueue;
  if (!enqueue) { try { enqueue = downloadQueue().enqueue.bind(downloadQueue()); } catch { return false; } }
  await warm(orphan.gameId);
  const game = gameOf(orphan.gameId);
  const release = (game?.releases || []).find(item => item.id === orphan.releaseId);
  if (!game || !release) { forget(orphan); return false; }
  enqueue(game, release, orphan.root);
  forget(orphan);
  return true;
}

/** Drops an orphan whose release no longer exists in the catalog. */
export function forget(orphan) {
  orphans = orphans.filter(item => item !== orphan);
  emit();
}

export function useRecoverable() {
  const [value, setValue] = useState(orphans);
  useEffect(() => {
    listeners.add(setValue);
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}
