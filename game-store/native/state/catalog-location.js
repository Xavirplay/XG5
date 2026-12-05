// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {FileSystem} from '@ps5-react/core';
import {consoleRoots} from './roots.js';

/**
 * Where the catalogue lives now: an `XG5` folder on the console, beside the app or in Homebrew.
 * It holds games.json, the config files and `catalog/part-N.json`; the image pack adds
 * `Images/covers|heroes|logos`. The app's own data (/data/XG5) no longer carries either.
 */
export const CATALOG_FOLDER = 'XG5';
const FALLBACK = '/data/homebrew/XG5';

let cached;

export function catalogDir(refresh = false) {
  if (!refresh && cached !== undefined) return cached;
  cached = locate();
  return cached;
}

/** The folder an update writes to: the found one, or Homebrew's XG5 so the next launch finds it. */
export const catalogWriteDir = () => catalogDir() || FALLBACK;

function mounts() {
  try { return FileSystem.mounts(); } catch { return []; }
}

function locate() {
  const candidates = ['/app0/XG5'];
  for (const root of consoleRoots(mounts)) candidates.push(`${root}/homebrew/${CATALOG_FOLDER}`);
  for (const dir of candidates) {
    try { if (FileSystem.exists(`${dir}/games.json`)) return dir; } catch { /* next */ }
  }
  // A folder prepared for the first update has no games.json yet.
  for (const dir of candidates) {
    try { if (FileSystem.exists(dir)) return dir; } catch { /* next */ }
  }
  return null;
}

const readDir = dir => {
  try { return FileSystem.readDir(dir) || []; } catch { return []; }
};

/** `covers`/`heroes`/`logos` inside the image pack: id (file stem) → absolute file path. */
export function artIndex(dir) {
  const base = dir || catalogDir();
  const index = {cover: {}, hero: {}, logo: {}};
  if (!base) return index;
  for (const folder of ['Images', 'images']) {
    const root = `${base}/${folder}`;
    for (const [kind, name] of [['cover', 'covers'], ['hero', 'heroes'], ['logo', 'logos']]) {
      for (const entry of readDir(`${root}/${name}`)) {
        if (entry.isDirectory) continue;
        const stem = entry.name.replace(/\.[^.]+$/, '');
        if (stem) index[kind][stem] = `${root}/${name}/${entry.name}`;
      }
    }
    if (Object.keys(index.cover).length || Object.keys(index.hero).length || Object.keys(index.logo).length) break;
  }
  return index;
}
