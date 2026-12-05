// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// The catalogue's releases and pages merged into four files (one request each, instead of two per
// game). The engine reads at most 4 MiB per request and 8 MiB per file, so a game's entry lands in
// the part its id hashes to; both the build script and this module must agree on that hash.
export const PART_COUNT = 4;

export function partOf(id) {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) hash = Math.imul(hash ^ id.charCodeAt(index), 16777619);
  return (hash >>> 0) % PART_COUNT;
}

export const partFile = number => `part-${number}.json`;
