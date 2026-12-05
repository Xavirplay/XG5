// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import '../i18n/testing.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {formatBytes, formatSize} from './size.js';

test('sizes are binary, the way the hosts and the site label files, and switch from MB to GB after rounding', () => {
  assert.equal(formatSize(0.5), '512 MB');
  assert.equal(formatBytes(999.4 * 2 ** 20), '999 MB');
  assert.equal(formatBytes(999.6 * 2 ** 20), '1 GB');
  assert.equal(formatBytes(127.169e9), '118.4 GB');
  assert.equal(formatSize(4096), '4096 GB');
});
