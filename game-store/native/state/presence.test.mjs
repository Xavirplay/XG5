// The presence ping's contract: on unless turned off, one stable random install id, and a stats
// answer that says nothing stays null. The console's Http is the test shim's, which resolves no.
import assert from 'node:assert/strict';
import test from 'node:test';
import {FileSystem} from '@ps5-react/core';

const saved = new Map();
FileSystem.readFile = path => saved.get(path) ?? undefined;
FileSystem.writeFile = (path, text) => saved.set(path, text);
FileSystem.rename = (from, to) => { saved.set(to, saved.get(from)); saved.delete(from); };
FileSystem.mkdir = () => {};
import {STATE_DIR} from './paths.js';
const settingsFile = `${STATE_DIR}/settings.json`;

import {ENDPOINT, fetchStats, setShareUsage, sharesUsage, startPresence} from './presence.js';

test('the packed counter address decodes whole', () => {
  assert.equal(ENDPOINT, 'https://xg5.wikigames.ir');
});

test('sharing is on by default and the switch persists', () => {
  assert.equal(sharesUsage(), true);
  setShareUsage(false);
  assert.equal(sharesUsage(), false);
  assert.equal(JSON.parse(saved.get(settingsFile)).shareUsage, false);
  setShareUsage(true);
  assert.equal(JSON.parse(saved.get(settingsFile)).shareUsage, undefined);
});

test('starting the ping mints one install id and keeps it', () => {
  startPresence();
  const first = JSON.parse(saved.get(settingsFile)).installId;
  assert.match(first, /^[a-f0-9]{32}$/);
  startPresence();
  assert.equal(JSON.parse(saved.get(settingsFile)).installId, first);
  setShareUsage(false);  // also stops the ping timer, so the test process can exit
});

test('a stats answer that says nothing stays null', async () => {
  assert.equal(await fetchStats(), null);
});
