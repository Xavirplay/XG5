// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// Where the app's lists live now: a file saved before the one-folder layout is copied over on its
// first read, once, and both the new copy and the old one answer the same.
import assert from 'node:assert/strict';
import test from 'node:test';
import {FileSystem} from '@ps5-react/core';

const files = new Map();
FileSystem.exists = path => files.has(path);
FileSystem.readFile = path => files.get(path);
FileSystem.writeFile = (path, text) => files.set(path, text);
FileSystem.mkdir = () => {};
FileSystem.rename = (from, to) => { files.set(to, files.get(from)); files.delete(from); };

import {STATE_DIR} from './paths.js';
import {loadList} from './saved.js';

test('a list saved before the one-folder layout is copied to the app folder', () => {
  const old = `${FileSystem.dataDir}/overdrive/settings.json`;
  files.set(old, JSON.stringify({shareUsage: false, installId: 'abc'}));
  assert.deepEqual(loadList('settings.json', 'settings'), {shareUsage: false, installId: 'abc'});
  assert.equal(files.get(`${STATE_DIR}/settings.json`), files.get(old));
});
