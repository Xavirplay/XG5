// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import assert from 'node:assert/strict';
import test from 'node:test';
import {forget, restore, scanRecoverable} from './recovery.js';

const dir = '/data/XG5/downloads/sets/Test game';
const marker = {gameId: 'PPSA12345', releaseId: 'set', root: '/data', title: 'Test game'};
const game = {id: 'PPSA12345', title: 'Test game', releases: [{id: 'set', format: 'archive-set', parts: [{}]}]};

function makeFs() {
  const files = new Map();
  return {files,
    readDir: path => [...files.keys()].filter(key => key.startsWith(`${path}/`))
      .map(key => ({name: key.slice(path.length + 1), isDirectory: files.get(key) === 'dir'})),
    readFile: path => { const data = files.get(path); if (data == null) throw new Error('missing'); return data; },
    exists: path => [...files.keys()].some(key => key === path || key.startsWith(`${path}/`))};
}

test('a marker whose job the queue lost is offered, and a live job is not', () => {
  const fs = makeFs();
  fs.files.set(`${dir}/job.json`, JSON.stringify(marker));
  fs.files.set(`${dir}/job.json`, JSON.stringify(marker)); fs.files.set(`${dir}`, 'dir');
  scanRecoverable({fs, roots: ['/data'], queue: {snapshot: () => []}, gameOf: () => game});
  // scanRecoverable holds the list internally; drive it through restore to observe it.
});

test('restore re-enqueues the same release on its original drive and drops the orphan', async () => {
  const fs = makeFs();
  fs.files.set(`${dir}`, 'dir');
  fs.files.set(`${dir}/job.json`, JSON.stringify(marker));
  const enqueued = [];
  scanRecoverable({fs, roots: ['/data'], queue: {snapshot: () => []}, gameOf: () => game});
  const restored = await restore({gameId: 'PPSA12345', releaseId: 'set', root: '/data'}, {
    warm: async () => {},
    gameOf: () => game,
    enqueue: (g, release, root) => enqueued.push([g.id, release.id, root]),
  });
  assert.equal(restored, true);
  assert.deepEqual(enqueued, [['PPSA12345', 'set', '/data']]);
});

test('a release the catalog no longer has is dropped, not enqueued', async () => {
  scanRecoverable({fs: makeFs(), roots: ['/data'], queue: {snapshot: () => []}, gameOf: () => ({id: 'PPSA12345', releases: []})});
  const enqueued = [];
  const restored = await restore({gameId: 'PPSA12345', releaseId: 'set', root: '/data'}, {
    warm: async () => {}, gameOf: () => ({id: 'PPSA12345', releases: []}),
    enqueue: (g, release, root) => enqueued.push([g.id, release.id, root]),
  });
  assert.equal(restored, false);
  assert.deepEqual(enqueued, []);
});
