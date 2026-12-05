// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {chooseLanguage, focusEnd, useLocale} from '../i18n/index.js';
import {NavItem} from './NavItem.jsx';

/**
 * The language, as two buttons at the end of the header bar: En and فارسی. The one the app speaks
 * is the bright one; the other switches to it.
 */
export function LanguageButtons({down, rtl}) {
  const {locale} = useLocale();
  return (
    <>
      <NavItem focusKey="nav:lang:en" label="En" current={locale === 'en'} compact
        onPress={() => chooseLanguage('en')} nextFocusDown={down} />
      <NavItem focusKey="nav:lang:fa" label="فارسی" current={locale === 'fa'} compact
        onPress={() => chooseLanguage('fa')} nextFocusDown={down}
        {...focusEnd(rtl, 'nav:lang:fa')} />
    </>
  );
}
