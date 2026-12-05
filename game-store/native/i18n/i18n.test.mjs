// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import test from 'node:test';
import {configure, formatDate, formatNumber, setLocale, subscribe, t} from './core.js';
import {SPAN_MAX, TEXT_MAX, fitBytes} from './fit.js';
import {formatDate as dateIn, formatList, formatNumber as numberIn, formatPercent} from './format.js';
import {compile, format} from './icu.js';
import {LOCALES, matchLocale} from './locales.js';
import {pluralCategory} from './plural.js';

const render = (message, params, locale = 'en') => format(compile(message), params, locale);

test('cardinal plural categories follow CLDR', () => {
  const categories = (locale, numbers) => numbers.map(n => pluralCategory(locale, n));
  assert.deepEqual(categories('en', [0, 1, 2, 1.5]), ['other', 'one', 'other', 'other']);
});

test('ICU messages: placeholders, plural with exact cases and #, select and quoting', () => {
  const games = '{count, plural, =0 {No games} one {# game} other {# games}}';
  assert.equal(render(games, {count: 0}), 'No games');
  assert.equal(render(games, {count: 1}), '1 game');
  assert.equal(render(games, {count: 2132}), '2,132 games');
  assert.equal(render('{n, plural, offset:1 =0 {nobody} one {you and # other} other {you and # others}}', {n: 3}),
    'you and 2 others');
  assert.equal(render('{parts, select, all {All parts} other {Archive}} verified', {parts: 'all'}), 'All parts verified');
  assert.equal(render('{parts, select, all {All parts} other {Archive}} verified', {parts: 'x'}), 'Archive verified');
  assert.equal(render("Saved progress can't be resumed"), "Saved progress can't be resumed");
  assert.equal(render("Type '{name}' or it''s {name}", {name: 'x'}), "Type {name} or it's x");
  assert.equal(render('{done} of {total}', {done: '1 GB'}), '1 GB of {total}');
  assert.equal(render('{share, number, percent}', {share: 0.45}, 'en'), '45%');
  assert.throws(() => compile('{count, plural, one {# game}}'), /Missing other case/);
  assert.throws(() => compile('{count'), SyntaxError);
});

test('numbers, percentages, dates and lists by locale, with Western digits', () => {
  assert.equal(numberIn('en', 1234567.891, {maximumFractionDigits: 2}), '1,234,567.89');
  assert.equal(numberIn('en', 3725.29, {maximumFractionDigits: 1, useGrouping: false}), '3725.3');
  assert.equal(formatPercent('en', 45), '45%');
  assert.equal(dateIn('en', '2021-10-14'), 'Oct 14, 2021');
  assert.equal(formatList('en', ['A', 'B', 'C']), 'A, B, and C');
  assert.equal(formatList('en', ['A', 'B']), 'A and B');
});

test('the system language maps to the closest translated locale', () => {
  assert.equal(matchLocale('en-GB'), 'en');
  assert.equal(matchLocale('fa'), 'fa');
  assert.equal(matchLocale('fa-IR'), 'fa');
  assert.equal(matchLocale('zh-Hans'), null);
  assert.equal(matchLocale('ko'), null);
  assert.equal(matchLocale(null), null);
});

test('the active locale falls back to English per message and re-renders subscribers', () => {
  const files = {
    en: {'game.download': 'Download', 'catalog.count': '{count, plural, one {# game} other {# games}}', 'only.en': 'Only English'},
    fa: {'game.download': 'دانلود', 'catalog.count': '{count, plural, one {# بازی} other {# بازی}}', 'only.en': '{broken'},
  };
  const loaded = [];
  configure(code => { loaded.push(code); return files[code]; });
  const changes = [];
  const unsubscribe = subscribe(code => changes.push(code));
  try {
    assert.equal(t('game.download'), 'Download');
    setLocale('fa');
    assert.equal(t('game.download'), 'دانلود');
    assert.equal(t('catalog.count', {count: 1500}), '1,500 بازی');
    assert.equal(t('only.en'), 'Only English');
    assert.equal(t('missing.key'), 'missing.key');
    assert.equal(formatNumber(1.5, {maximumFractionDigits: 1}), '1.5');
    assert.deepEqual(loaded, ['en', 'fa']);
    assert.deepEqual(changes, ['fa']);
  } finally {
    setLocale('en');
    unsubscribe();
  }
});

test('with the app folder unreadable, every locale shows the bundled English, logging each file once', context => {
  const english = JSON.parse(readFileSync(new URL('./locales/en.json', import.meta.url), 'utf8'));
  const reads = [];
  const log = context.mock.method(console, 'log', () => {});
  configure(code => { reads.push(code); throw new Error(`fs.readFile /app0/i18n/locales/${code}.json: No such file or directory`); }, english);
  try {
    assert.equal(t('browse.addToFavorites'), 'Add to favorites');
    setLocale('fa');
    assert.equal(t('browse.addToFavorites'), 'Add to favorites');
    assert.equal(t('browse.favorited'), 'Favorite');
    assert.deepEqual(reads, ['fa']);
    assert.equal(log.mock.callCount(), 1);
  } finally {
    setLocale('en');
  }
});

test('locale files: English is complete ICU, Persian holds only English keys', () => {
  const dir = new URL('./locales/', import.meta.url);
  const read = name => JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
  const en = read('en.json');
  for (const [key, message] of Object.entries(en)) assert.doesNotThrow(() => compile(message), key);
  const files = readdirSync(dir).filter(name => name.endsWith('.json'));
  assert.deepEqual(files.sort(), LOCALES.map(locale => `${locale.code}.json`).sort());
  for (const {code} of LOCALES.filter(locale => locale.code !== 'en')) {
    for (const [key, message] of Object.entries(read(`${code}.json`))) {
      assert.ok(key in en, `${code}: ${key} is not an English key`);
      assert.doesNotThrow(() => compile(message), `${code}: ${key}`);
    }
  }
});

// The longest a message can render, in UTF-8 bytes: the longest plural or select case, an argument
// as long as a game size or a short title.
const ARGUMENT_BYTES = 16;
const longest = parts => parts.reduce((sum, part) => sum + (typeof part === 'string' ? Buffer.byteLength(part)
  : part.cases ? Math.max(...Object.values(part.cases).map(longest)) : ARGUMENT_BYTES), 0);

test('every message fits a Text node with room for its arguments', () => {
  const dir = new URL('./locales/', import.meta.url);
  for (const {code} of LOCALES) {
    const messages = JSON.parse(readFileSync(new URL(`${code}.json`, dir), 'utf8'));
    for (const [key, message] of Object.entries(messages)) {
      assert.ok(longest(compile(message)) <= TEXT_MAX - 15, `${code}: ${key} is too long for a Text node`);
    }
  }
});

test('fitBytes cuts at a character and ends with an ellipsis within the byte limit', () => {
  const bytes = text => Buffer.byteLength(text);
  assert.equal(fitBytes('Download'), 'Download');
  const hanzi = '游戏'.repeat(100);
  assert.equal(bytes(fitBytes(hanzi)), TEXT_MAX);
  assert.ok(fitBytes(hanzi).endsWith('…'));
  const hindi = fitBytes('डाउनलोड पूरा हुआ '.repeat(10), SPAN_MAX);
  assert.ok(bytes(hindi) <= SPAN_MAX && hindi.endsWith('…') && !hindi.includes('\ufffd'));
  assert.equal(fitBytes('a'.repeat(255)), 'a'.repeat(255));
  assert.equal(fitBytes(`${'a'.repeat(254)}é`), `${'a'.repeat(252)}…`);
  assert.equal(fitBytes('😀'.repeat(70), 9), '😀…');
});
