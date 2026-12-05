// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// Hosts that encrypt every archive with their site name and never say so in the catalog: the app
// carries the known password itself, and never guesses one for a host it doesn't know.
import assert from 'node:assert/strict';
import test from 'node:test';
import {archivePassword} from './archive-password.js';

test('a host with a known site password gets it without catalog metadata', () => {
  const set = {url: 'https://dl4.top2download.com/god.of.war.3/PS4/Base/part01.rar',
    parts: [{sources: [{url: 'https://dl4.top2download.com/god.of.war.3/PS4/Base/part01.rar'}]}]};
  assert.equal(archivePassword(set), 'top2download.ir');
});

test('a catalogued password wins over the site guess', () => {
  const set = {url: 'https://dl4.top2download.com/x/part01.rar',
    parts: [{sources: [{url: 'https://dl4.top2download.com/x/part01.rar', archivePassword: 'the real one'}]}]};
  assert.equal(archivePassword(set), 'the real one');
});

test('an unknown host gets no guessed password', () => {
  const set = {url: 'https://example.com/x/part01.rar',
    parts: [{sources: [{url: 'https://example.com/x/part01.rar'}]}]};
  assert.equal(archivePassword(set), undefined);
});

test('conflicting catalogued passwords still refuse to choose', () => {
  const set = {parts: [{sources: [{url: 'https://dl4.top2download.com/x/part01.rar', archivePassword: 'a'},
    {url: 'https://dl4.top2download.com/x/part02.rar', archivePassword: 'b'}]}]};
  assert.throws(() => archivePassword(set), /conflicting/);
});
