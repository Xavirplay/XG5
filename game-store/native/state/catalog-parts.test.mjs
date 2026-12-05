// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import assert from 'node:assert/strict';
import test from 'node:test';
import {PART_COUNT, partFile, partOf} from './catalog-parts.js';

// The catalog build picks a part with this exact hash; a drift here leaves pages without their
// bundled data and every one of them falls back to a network request.
test('every title id lands in one of the four parts, and always the same one', () => {
  assert.equal(PART_COUNT, 4);
  const ids = ['PPSA28336', 'CUSA11711', 'PPSA23908', 'PPSA00001', 'CUSA99999'];
  for (const id of ids) {
    assert.equal(partOf(id), partOf(id));
    assert.ok(partOf(id) >= 0 && partOf(id) < PART_COUNT);
  }
  assert.equal(partOf('PPSA28336'), 1);
  assert.equal(partFile(3), 'part-3.json');
});
