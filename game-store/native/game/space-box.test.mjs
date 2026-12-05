// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import '../i18n/testing.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const GB = 1e9;

// The sheet's floating space box: every link needs its download plus what its content takes once
// extracted — a base set unpacks to the viewed edition's install size, an update/DLC set holds only
// its own pkg, and a package installs its own bytes one to one. The edition is the one being viewed,
// never the page's other platform.
const boxNeed = (release, editionGb) => {
  const archive = Boolean(release?.parts?.length) || release?.format === 'archive-set';
  const base = !/update|dlc|patch|backport|original/i.test(`${release?.label || ''} ${release?.filename || ''}`);
  const after = archive && base
    ? Math.round((editionGb || 0) * GB) || release?.sizeBytes || 0
    : release?.sizeBytes ?? 0;
  return (release?.sizeBytes ?? 0) + after;
};

test('a package needs its download and its installed copy, so the extracted line shows for it too', () => {
  const update = {sizeBytes: 1.5 * GB, format: 'pkg'};
  assert.equal(boxNeed(update, 25.7), 3 * GB);
});

test('an update set unpacks to its own pkg, not the whole edition’s install size', () => {
  const update = {sizeBytes: 6.4 * GB, format: 'archive-set', parts: [{}, {}], label: 'Update v1.10 FW +9.00'};
  assert.equal(boxNeed(update, 25.7), 12.8 * GB);
  assert.notEqual(boxNeed(update, 25.7), 6.4 * GB + 25.7 * GB);
});

test('a base set adds the viewed edition’s install size, not the page’s own', () => {
  const set = {sizeBytes: 22.8 * GB, format: 'archive-set', parts: [{}, {}, {}], label: 'Base FW +6.72'};
  assert.equal(boxNeed(set, 21.7), 44.5 * GB);
  assert.notEqual(boxNeed(set, 21.7), boxNeed(set, 75.4));
});

test('a set of an edition with no install size falls back to the link’s own size rather than another platform’s', () => {
  const set = {sizeBytes: 4 * GB, format: 'archive-set', parts: [{}]};
  assert.equal(boxNeed(set, 0), 8 * GB);
});
