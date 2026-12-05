// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {Text, View} from '@ps5-react/core';
import {useLocale, useT} from '../i18n/index.js';

// What the download page's formats mean, in the app's own language: which one a firmware can run, how
// a PKG installs, and where to say a link is dead. Shown under the cover, below About.
export function FormatsHelp() {
  const t = useT();
  const {rtl} = useLocale();
  const style = rtl ? {writingDirection: 'rtl', textAlign: 'right'} : undefined;
  const lines = ['formatsHelp.pfs', 'formatsHelp.pkg', 'formatsHelp.keep', 'formatsHelp.report'];
  return (
    <View className="w-[600px] gap-2">
      <Text className="font-sans text-xl font-semibold tracking-tight text-fg">{t('formatsHelp.title')}</Text>
      <View className="gap-1.5">
        {lines.map(key => (
          <Text key={key} style={style} className="w-[600px] font-sans text-[15px] leading-relaxed text-muted">{t(key)}</Text>
        ))}
        {/* The handle stays left-to-right even in a right-to-left block, or the "@" drifts. */}
        <Text style={rtl ? {textAlign: 'right'} : undefined} className="w-[600px] font-sans text-[15px] leading-relaxed text-muted">@XG5store</Text>
      </View>
    </View>
  );
}
