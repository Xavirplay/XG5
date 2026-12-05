// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later.
import {useState} from 'react';
import {FocusScope, Text, View} from '@ps5-react/core';
import {useLocale, useT} from '../i18n/index.js';
import {Button} from '../ui/Button.jsx';
import {FocusRing} from '../ui/FocusRing.jsx';
import {Icon} from '../ui/Icon.jsx';
import {colors} from '../ui/colors.js';

// The catalog writes a game's warning as plain lines, in the language the uploader wrote them; a
// Persian line reads right-to-left even when the rest of the app is English.
const RTL_TEXT = /[؀-ۿ]/;
const lineStyle = line => (RTL_TEXT.test(line) ? {writingDirection: 'rtl', textAlign: 'right'} : undefined);

// A Text node drops everything past 255 UTF-8 bytes; a Persian line reaches that in about 120
// characters. Each line is cut at a word boundary into chunks that fit, so nothing goes missing.
const MAX_BYTES = 220;
const bytesOf = char => (char.codePointAt(0) < 0x80 ? 1 : char.codePointAt(0) < 0x800 ? 2 : 3);
function fitChunks(text) {
  const chunks = [];
  let current = '', size = 0;
  for (const word of text.split(' ')) {
    const width = [...word].reduce((sum, char) => sum + bytesOf(char), 0) + (current ? 1 : 0);
    if (current && size + width > MAX_BYTES) { chunks.push(current); current = word; size = width; }
    else { current = current ? `${current} ${word}` : word; size += width; }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * A game's own warning, shown before its download can start: the person ticks the box, and only
 * then does the Download button work. The catalog writes it per language; an older entry may be a
 * plain array. `onAccept` continues the press that opened the dialog.
 */
export function WarningDialog({title, warning, onAccept, onClose}) {
  const t = useT();
  const {locale} = useLocale();
  const lines = Array.isArray(warning) ? warning : warning?.[locale] ?? warning?.en ?? warning?.fa ?? [];
  const [agreed, setAgreed] = useState(false);
  // Close first: the acceptance opens the download sheet, and a close after it would shut that.
  const accept = () => { onClose(); onAccept(); };
  return (
    <FocusScope trap autoFocus onBack={() => { onClose(); return true; }}>
      <View className="absolute inset-0 z-50 items-center justify-center bg-canvas/95">
        <View className="w-[980px] gap-5 rounded-xl border border-line bg-surface p-8">
          <Text className="font-sans text-2xl font-semibold text-fg">{t('warning.title')}</Text>
          <Text className="w-[900px] font-sans text-base text-muted">{title}</Text>
          {lines.flatMap((line, index) => fitChunks(line).map((chunk, part) => (
            <Text key={`${index}-${part}`} style={lineStyle(line)} className="w-[900px] font-sans text-base leading-7 text-fg">{chunk}</Text>
          )))}
          <View focusKey="warning:agree" onPress={() => setAgreed(value => !value)}
            className="relative flex-row items-center gap-3 rounded-lg px-2 py-2 focused:bg-surface-2">
            <FocusRing />
            <View className={`size-6 items-center justify-center rounded border ${agreed ? 'border-fg bg-fg' : 'border-line'}`}>
              {agreed ? <Icon name="check" size={16} color={colors.canvas} /> : null}
            </View>
            <Text className="font-sans text-base text-fg">{t('warning.agree')}</Text>
          </View>
          <View className="flex-row gap-3">
            {/* The Download button exists only after the box is ticked. */}
            {agreed ? <Button variant="primary" size="lg" label={t('download.button.idle')} onPress={accept} /> : null}
            <Button variant="outline" size="lg" label={t('urlDialog.cancel')} onPress={onClose} />
          </View>
        </View>
      </View>
    </FocusScope>
  );
}
