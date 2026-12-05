// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {catalogEpoch, games} from '../state/catalog.js';

// QuickJS ships String.prototype.normalize, so "pokemon" finds "Pokémon" as on the web store.
const fold = text => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Built on the first search and rebuilt when the catalog reloads (R3): refolding per keystroke
// would reread every title each time.
let haystacks = [];
let builtAt = -1;

export function searchGames(query) {
  if (builtAt !== catalogEpoch && games.length) {
    haystacks = games.map(game => fold(`${game.title} ${game.developer} ${game.publisher}`));
    builtAt = catalogEpoch;
  }
  const needle = fold(query.trim());
  return needle ? games.filter((_, i) => (haystacks[i] ?? '').includes(needle)) : games;
}
