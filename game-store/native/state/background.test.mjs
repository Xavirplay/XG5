// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// Background mode: the queue hands a file download to the daemon payload — one spawn, a queue
// line with the resolved URL, progress drawn from the status file, pause as a command file — and
// the engine bridge never sees the job. The daemon's interface files live in the core shim's
// FileSystem; the queue's own paths use the fixture's, exactly as on the console.
import assert from 'node:assert/strict';
import test from 'node:test';
import {FileSystem, Payloads} from '@ps5-react/core';

const shim = new Map();
FileSystem.readFile = path => shim.get(path) ?? null;
FileSystem.writeFile = (path, text) => shim.set(path, String(text));
FileSystem.appendFile = (path, text) => shim.set(path, (shim.get(path) ?? '') + text);
FileSystem.rename = (from, to) => { const data = shim.get(from); shim.delete(from); if (data !== undefined) shim.set(to, data); };
FileSystem.mkdir = () => {};
FileSystem.exists = path => shim.has(path);

const spawns = [];
Payloads.run = (program, request) => { spawns.push({program, request}); return true; };

const {createDownloadQueue} = await import('./download-queue.js');
import {setBackground} from './background.js';

const game = {id: 'PPSA12345', titleId: 'PPSA12345', title: 'Test game'};
const release = {id: 'image', filename: 'game.bin', format: 'binary', url: 'https://example.com/file', sizeBytes: 100};
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

function fixture() {
  const files = new Map();
  const fs = {exists: path => [...files.keys()].some(key => key === path), readFile: path => files.get(path),
    writeFile: (path, data) => files.set(path, data), rename() {}, mkdir() {}, remove: path => files.delete(path),
    removeTree() {}, removeAsync: async () => {},
    stat: path => path === '/data' ? {isDirectory: true, device: '1', inode: '2'} : files.has(path) ? {isFile: true} : null,
    diskUsage: () => ({free: 1e9})};
  const downloads = {enqueue() { throw new Error('the engine must not see a delegated download'); }};
  const formats = {artifact: (r, root) => ({destination: `${root}/${r.filename}`, directory: root, nextAction: 'file-downloaded'}),
    detected: (r, root) => ({destination: `${root}/${r.filename}`, directory: root, nextAction: 'file-downloaded'}),
    manifest: value => value};
  const notifications = {show: () => true};
  const dependencies = {fs, downloads, formats, http: {async request() { return {ok: true, json: async () => ({})}; }},
    dataDir: '/download0', platform: 'ps5', notifications, power: {keepAwake() {}},
    archives: {inspect: () => ({kind: '', refusal: ''}), extract: () => ({done: new Promise(() => {}), subscribe: () => () => {}, cancel() {}})},
    wait: async () => {}};
  return {files, dependencies, queue: createDownloadQueue(dependencies)};
}

test('background mode delegates the download to the daemon and follows its status file', async () => {
  setBackground(true);
  assert.equal(spawns.length, 0, 'nothing spawns until a download needs it');
  const f = fixture();
  const id = f.queue.enqueue(game, release, '/data');
  f.queue.resume(id);
  await settle();

  assert.equal(spawns.length, 1, 'one spawn');
  assert.equal(spawns[0].program, 'downloader.elf');
  const paths = spawns[0].request.match(/queue=(\S+) status=(\S+) commands=(\S+)/);
  assert.ok(paths, 'the request line carries the three paths');

  // The queue line: the resolved URL and destination reach the daemon with the job's id.
  const line = (shim.get(paths[1]) ?? '').trim().split('\t');
  assert.equal(line[0], id);
  assert.equal(line[1], release.url);
  assert.equal(line[2], '/data/game.bin');

  const job = () => f.queue.snapshot()[0];
  const status_path = paths[2].replace(/commands$/, 'status.json');
  shim.set(status_path, JSON.stringify({jobs: {[id]: {state: 'downloading', written: 400, total: 1000}}}));
  await new Promise(resolve => setTimeout(resolve, 700));  // the daemon's first status pass
  assert.equal(job().state, 'downloading');
  assert.equal(job().written, 400);

  // The pause goes out as a command file; the daemon's paused state parks the row.
  f.queue.pause(id);
  await settle();
  const command = [...shim.keys()].find(path => path.endsWith('.cmd') && (shim.get(path) ?? '').includes('pause'));
  assert.match(shim.get(command) ?? '', /pause/, 'the pause reached the commands folder');
  shim.set(status_path, JSON.stringify({jobs: {[id]: {state: 'paused', written: 400, total: 1000}}}));
  await new Promise(resolve => setTimeout(resolve, 700));
  assert.equal(job().state, 'paused');

  setBackground(false);
  assert.ok([...shim.keys()].some(path => shim.get(path)?.includes('shutdown')), 'turning it off shuts the daemon down');
});
