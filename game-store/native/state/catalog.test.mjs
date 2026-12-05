// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// The catalogue lives in the XG5 folder on the console: boot reads it from disk, and the only
// network touch is the person's Update from GitHub.
import assert from 'node:assert/strict';
import test from 'node:test';
import {Downloads, FileSystem, Http} from '@ps5-react/core';
import {activeNotice, catalogUpdate, getGame, loadRemoteCatalog, loadRemoteConfig, listedId,
  reloadCatalog, REMOTE_BASE, twins, warmGame} from './catalog.js';

const DIR = '/data/homebrew/XG5';
const CATALOG = [
  {id: 'CUSA57220', title: 'EA SPORTS FC 27', platform: 'ps4', work: 101, genres: [], art: {}},
  {id: 'PPSA34015', title: 'EA SPORTS FC 27', platform: 'ps5', work: 101, genres: [], art: {}},
];

function memory(initial = {}, listings = {}) {
  const files = new Map(Object.entries(initial));
  const original = {...FileSystem};
  FileSystem.readFile = path => {
    if (!files.has(path)) throw new Error(`ENOENT ${path}`);
    return files.get(path);
  };
  FileSystem.writeFile = (path, value) => { files.set(path, String(value)); };
  FileSystem.mkdir = () => {};
  FileSystem.rename = (from, to) => { files.set(to, files.get(from)); files.delete(from); };
  FileSystem.remove = path => { files.delete(path); };
  FileSystem.removeTree = path => { for (const key of [...files.keys()]) if (key === path || key.startsWith(`${path}/`)) files.delete(key); };
  FileSystem.stat = path => (files.has(path) ? {size: files.get(path).length} : null);
  FileSystem.exists = path => files.has(path) || Object.keys(listings).includes(path);
  FileSystem.readDir = path => listings[path] || [];
  FileSystem.mounts = () => [];
  return {files, restore: () => Object.assign(FileSystem, original)};
}

test('the packed update host decodes whole', () => {
  assert.match(REMOTE_BASE, /^https:\/\/[a-z0-9.-]+(\.[a-z]+)+(\/[A-Za-z0-9_-]*)?$/);
});

test('boot opens the catalogue from the XG5 folder and asks the network nothing', async () => {
  const fs = memory({
    [`${DIR}/games.json`]: JSON.stringify(CATALOG),
    [`${DIR}/features.json`]: '[]',
    [`${DIR}/catalog/saved-version`]: 'v-old',
  });
  let calls = 0;
  Http.request = async () => { calls++; return {ok: true, status: 200, json: async () => ({version: 'v-old'}), text: async () => '[]'}; };
  try {
    assert.equal(await loadRemoteCatalog(), true);
    assert.equal(calls, 0);
    assert.deepEqual(twins.map(twin => twin.id), ['CUSA57220']);
    // Update compares the version first; equal means nothing is downloaded.
    assert.equal(await catalogUpdate(), 'current');
    assert.equal(calls, 1);
  } finally { fs.restore(); }
});

test('a hidden twin maps to its work’s listed card, whichever platform was saved', async () => {
  const fs = memory({[`${DIR}/games.json`]: JSON.stringify(CATALOG), [`${DIR}/features.json`]: '[]'});
  try {
    assert.equal(await loadRemoteCatalog(), true);
    assert.equal(listedId('CUSA57220'), 'PPSA34015');
    assert.equal(listedId('PPSA34015'), 'PPSA34015');
  } finally { fs.restore(); }
});

test('Update from GitHub writes the games, text and parts into XG5', async () => {
  const listings = Object.fromEntries(Object.keys({}).map(key => [key, []]));
  const fs = memory({[`${DIR}/features.json`]: '[]'}, listings);
  const parts = [0, 1, 2, 3].map(() => JSON.stringify({}));
  Http.request = async url => {
    assert.ok(url.startsWith(REMOTE_BASE), url);
    if (url.includes('catalog-version.json')) return {ok: true, status: 200, json: async () => ({version: 'v-new'}), text: async () => '{"version":"v-new"}'};
    if (url.includes('part-')) return {ok: true, status: 200, text: async () => parts.shift()};
    if (url.includes('games.json')) return {ok: true, status: 200, text: async () => JSON.stringify(CATALOG)};
    if (url.includes('config.json') || url.includes('edits.json')) return {ok: true, status: 200, text: async () => '{}'};
    return {ok: true, status: 200, text: async () => '[]'};
  };
  try {
    assert.equal(await catalogUpdate(() => {}), 'updated');
    assert.deepEqual(JSON.parse(fs.files.get(`${DIR}/games.json`)).map(game => game.id), ['CUSA57220', 'PPSA34015']);
    assert.equal(fs.files.get(`${DIR}/catalog/saved-version`), 'v-new');
    assert.ok(fs.files.has(`${DIR}/catalog/part-0.json`));
    assert.ok(fs.files.has(`${DIR}/config.json`));
  } finally { fs.restore(); }
});

test('Update from GitHub downloads the catalogue images into XG5/Images', async () => {
  const fs = memory({[`${DIR}/features.json`]: '[]'});
  const enqueued = [];
  const original = Downloads.enqueue;
  Downloads.enqueue = options => { enqueued.push(options); return {done: Promise.resolve()}; };
  const games = [
    {id: 'PPSA1', title: 'One', platform: 'ps5', work: 1, genres: [],
      art: {cover: 'https://whiteravix.github.io/XCat5/covers/PPSA1.jpg', logo: 'https://whiteravix.github.io/XCat5/logos/PPSA1.png'}},
  ];
  const parts = [0, 1, 2, 3].map(() => '{}');
  Http.request = async url => {
    if (url.includes('catalog-version.json')) return {ok: true, status: 200, json: async () => ({version: 'v-img'})};
    if (url.includes('part-')) return {ok: true, status: 200, text: async () => parts.shift()};
    if (url.includes('games.json')) return {ok: true, status: 200, text: async () => JSON.stringify(games)};
    if (url.includes('config.json') || url.includes('edits.json')) return {ok: true, status: 200, text: async () => '{}'};
    return {ok: true, status: 200, text: async () => '[]'};
  };
  try {
    assert.equal(await catalogUpdate(() => {}), 'updated');
    assert.deepEqual(enqueued.map(item => item.destination), [
      `${DIR}/Images/covers/PPSA1.jpg`, `${DIR}/Images/logos/PPSA1.png`]);
    assert.ok(enqueued.every(item => item.unlimited === true && item.rejectHtml === true));
  } finally { Downloads.enqueue = original; fs.restore(); }
});

test('a game reads its releases and page from the catalogue folder without a request', async () => {
  const fs = memory({
    [`${DIR}/games.json`]: JSON.stringify([{id: 'PPSA00001', title: 'Local', platform: 'ps5', work: 1, genres: [], art: {}}]),
    [`${DIR}/features.json`]: '[]',
    [`${DIR}/data/releases/PPSA00001.json`]: JSON.stringify([{id: 'r1', provider: 'P30Day', label: 'Game', url: 'https://e.test/a.rar'}]),
    [`${DIR}/data/pages/PPSA00001.json`]: JSON.stringify({about: ['Local text'], shots: [], summary: 'Local'}),
  });
  let calls = 0;
  Http.request = async () => { calls++; return {ok: false, status: 500, text: async () => ''}; };
  try {
    assert.equal(await loadRemoteCatalog(), true);
    await warmGame('PPSA00001');
    assert.equal(calls, 0);
    assert.equal(getGame('PPSA00001').summary ?? getGame('PPSA00001').shortDescription, 'Local');
    assert.equal(getGame('PPSA00001').releases.length, 1);
  } finally { fs.restore(); }
});

test('remote config, edits and notices are read from the catalogue folder', async () => {
  const fs = memory({
    [`${DIR}/config.json`]: JSON.stringify({strings: {en: {'notice.continue': 'OK'}}}),
    [`${DIR}/notices.json`]: JSON.stringify([
      {id: 'old', en: ['expired'], fa: [], expires: '2000-01-01'},
      {id: 'now', en: ['Maintenance tonight.'], fa: ['امشب'], expires: '2999-01-01'},
    ]),
    [`${DIR}/edits.json`]: JSON.stringify({PPSA1: {title: 'Fixed Title', page: {summary: 'Edited'}}}),
    [`${DIR}/games.json`]: JSON.stringify([{id: 'PPSA1', title: 'Old', platform: 'ps5', work: 1, genres: [], art: {}}]),
    [`${DIR}/features.json`]: '[]',
    [`${DIR}/data/pages/PPSA1.json`]: JSON.stringify({about: [], shots: [], summary: ''}),
  });
  try {
    const config = await loadRemoteConfig();
    assert.equal(config.strings.en['notice.continue'], 'OK');
    assert.equal(activeNotice(Date.parse('2026-11-18T12:00:00Z'))?.id, 'now');
    assert.equal(activeNotice(Date.parse('3000-01-01T12:00:00Z')), null);
    assert.equal(await loadRemoteCatalog(), true);
    assert.equal(getGame('PPSA1').title, 'Fixed Title');
  } finally { fs.restore(); }
});

test('reloadCatalog is the only path that reads GitHub without an update', async () => {
  const fs = memory({[`${DIR}/games.json`]: JSON.stringify(CATALOG), [`${DIR}/features.json`]: '[]'});
  let calls = 0;
  Http.request = async () => { calls++; return {ok: true, status: 200, text: async () => JSON.stringify(CATALOG)}; };
  try {
    await reloadCatalog();
    assert.ok(calls > 0);
  } finally { fs.restore(); }
});
