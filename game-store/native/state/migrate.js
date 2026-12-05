// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {FileSystem as fs} from '@ps5-react/core';
import {APP_DIR, CACHE_DIR, LEGACY_DIR, LOG_DIR, QUEUE_DIR, STATE_DIR, downloadsOn} from './paths.js';

// What builds before the one-folder layout left around. Each move is a rename on the same filesystem,
// and every step is guarded: a migration that cannot run must never keep the app from opening.
const ENGINE = '/data/ps5-react/PPSA07070';
const FALLBACK_STATE = `${fs.dataDir}/${LEGACY_DIR}`;
const LEGACY_INTERNAL = `/data/${LEGACY_DIR}`;
let migrated = false;

const parent = path => path.slice(0, path.lastIndexOf('/'));

function move(from, to) {
  try {
    if (fs.exists(to) || !fs.exists(from)) return false;
    fs.mkdir(parent(to), {recursive: true});
    fs.rename(from, to);
    console.log(`[migrate] ${from} -> ${to}`);
    return true;
  } catch (error) {
    console.log(`[migrate] ${from} left in place: ${error.message}`);
    return false;
  }
}

/**
 * Copies every file the app's data folder still holds into the app folder and removes it. A write
 * that fails stops the move before the delete, so the old folder is only ever removed when its
 * contents are already in the new one.
 */
function adoptState() {
  let entries;
  try { entries = fs.readDir(FALLBACK_STATE); } catch { return; }
  try { fs.mkdir(STATE_DIR, {recursive: true}); }
  catch (error) { console.log(`[migrate] ${STATE_DIR} not writable: ${error.message}`); return; }
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const from = `${FALLBACK_STATE}/${entry.name}`, to = `${STATE_DIR}/${entry.name}`;
    try {
      if (!fs.exists(to)) fs.writeFile(to, fs.readFile(from));
    } catch (error) { console.log(`[migrate] ${from} not copied: ${error.message}`); return; }
  }
  try { fs.removeTree(FALLBACK_STATE); console.log(`[migrate] ${FALLBACK_STATE} removed`); }
  catch (error) { console.log(`[migrate] ${FALLBACK_STATE} kept: ${error.message}`); }
}

function removeEmpty(directory) {
  try { if (!fs.readDir(directory).length) fs.remove(directory); } catch { /* gone or unreadable */ }
}

/** Runs once per launch, before anything reads the queue or the logs. */
export function migrate() {
  if (migrated) return;
  migrated = true;
  try { fs.mkdir(APP_DIR, {recursive: true}); }
  catch (error) { console.log(`[migrate] ${APP_DIR} not created: ${error.message}`); return; }

  // The queue and the downloads a drive already holds keep their jobs and their bytes.
  move(`${ENGINE}/queue`, QUEUE_DIR);
  move(`${ENGINE}/queue/downloads.json`, `${QUEUE_DIR}/downloads.json`);
  move('/data/downloads', downloadsOn('/data'));
  // Logs from before the move: kept where a person can still send them, under the app's folder.
  if (fs.exists(`${ENGINE}/app.log`)) move(`${ENGINE}/app.log`, `${LOG_DIR}/legacy/app.log`);
  if (fs.exists(`${ENGINE}/app.prev.log`)) move(`${ENGINE}/app.prev.log`, `${LOG_DIR}/legacy/app.prev.log`);
  // The image cache is the one thing safe to throw away: the engine made a fresh one at launch.
  try {
    if (fs.exists(`${ENGINE}/cache`)) { fs.removeTree(`${ENGINE}/cache`); console.log('[migrate] old image cache removed'); }
  } catch (error) { console.log(`[migrate] old image cache kept: ${error.message}`); }
  // The update marker says an image swap already happened; it must survive the swap.
  move(`${FALLBACK_STATE}/pending-image.json`, `${STATE_DIR}/pending-image.json`);
  // A feed override a person wrote by hand moves with the rest.
  move(`${ENGINE}/xg5/update-feed`, `${STATE_DIR}/update-feed`);
  // The queue's oldest home: the file moves into the queue folder and the folder goes.
  move(`${LEGACY_INTERNAL}/downloads.json`, `${QUEUE_DIR}/downloads.json`);
  try {
    if (fs.exists(LEGACY_INTERNAL)) { fs.removeTree(LEGACY_INTERNAL); console.log(`[migrate] ${LEGACY_INTERNAL} removed`); }
  } catch (error) { console.log(`[migrate] ${LEGACY_INTERNAL} kept: ${error.message}`); }

  // The app's lists (settings, favorites, recent, searches) move whole, then the old folder goes.
  // Nothing is deleted when a copy fails, so a card set can never be lost by upgrading.
  adoptState();

  removeEmpty(ENGINE);
  removeEmpty('/data/ps5-react');
}
