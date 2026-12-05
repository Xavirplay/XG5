// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// What QuickJS's missing Intl would know about each locale, from CLDR. Digits stay Western (0-9)
// everywhere, Arabic and Bengali included, so numbers read the same across the app and the catalog.
//   group/decimal  separators; `indian` groups 12,34,567; `minGroup` 2 leaves 4-digit numbers whole
//   percent        where the number goes: "45 %" in German
//   date           the yMMMd pattern: d day, M month number, MMM short month, y year
//   list           and-list separators: between items, before the last, and between a pair
const NBSP = ' ', NNBSP = ' ';

export const SOURCE_LOCALE = 'en';

export const LOCALES = [
  {code: 'en', name: 'English', group: ',', decimal: '.', percent: '{n}%', date: '{MMM} {d}, {y}',
    months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    list: [', ', ', and ', ' and ']},
  {code: 'fa', name: 'فارسی', rtl: true, group: ',', decimal: '.', percent: '{n}%', date: '{d} {MMM} {y}',
    months: ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'],
    list: ['، ', ' و ', ' و ']},
];

const byCode = new Map(LOCALES.map(locale => [locale.code, locale]));

/** The locale data for `code`, English for an unknown one. */
export const localeData = code => byCode.get(code) ?? byCode.get(SOURCE_LOCALE);

export const isRTL = code => Boolean(byCode.get(code)?.rtl);

/**
 * The supported locale closest to a BCP 47 tag ("fa-IR" → "fa"), or null when the language is not
 * translated.
 */
export function matchLocale(tag) {
  if (!tag) return null;
  const [language] = tag.replace(/_/g, '-').split('-');
  const exact = LOCALES.find(locale => locale.code.toLowerCase() === tag.toLowerCase().replace(/_/g, '-'));
  if (exact) return exact.code;
  return LOCALES.find(locale => locale.code.split('-')[0] === language.toLowerCase())?.code ?? null;
}
