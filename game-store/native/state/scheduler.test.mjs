// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import assert from 'node:assert/strict';
import test from 'node:test';
import {typedTime} from './scheduler.js';

// The keypad types four digits; anything that is not a real 24-hour time must be refused there,
// because the stored value drives the download window.
test('four typed digits become a 24-hour time, or nothing', () => {
  assert.equal(typedTime('0200'), '02:00');
  assert.equal(typedTime('2345'), '23:45');
  assert.equal(typedTime('0000'), '00:00');
  assert.equal(typedTime('2400'), null);
  assert.equal(typedTime('1260'), null);
  assert.equal(typedTime('020'), null);
  assert.equal(typedTime('02000'), null);
  assert.equal(typedTime('02:0'), null);
});
