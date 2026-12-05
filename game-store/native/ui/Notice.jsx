// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {FocusScope, Text, View} from '@ps5-react/core';
import {NOTICE} from '../i18n/notice.js';
import {useT} from '../i18n/index.js';
import {Button} from './Button.jsx';
import {Icon} from './Icon.jsx';

// Each line reads in its own direction: the English ones left to right, the Persian ones right to
// left, and each sits against the side it starts from.
const EN = {writingDirection: 'ltr', textAlign: 'left'};
const FA = {writingDirection: 'rtl', textAlign: 'right'};

/**
 * The notice the store shows before it opens: a warning, then the project's own note in English
 * and in Persian. It names the project, so it reads the same in both languages whatever the app's
 * own language is. The box hugs its content: no line is given a width to overflow, because a Text
 * never wraps — every line in NOTICE is already short.
 */
export function Notice({onContinue, notice}) {
  const t = useT();
  // A notice from the host (notices.json) replaces the built-in text; the box only ever shows one.
  const remote = notice && Array.isArray(notice.en) && notice.en.length > 0 ? notice : null;
  return (
    <FocusScope trap autoFocus onBack={() => true} onAction={() => true}>
      <View className="absolute inset-0 z-50 items-center justify-center bg-canvas/95 px-12">
        <View className="gap-3 rounded-2xl border border-line bg-surface px-10 py-7">
          {remote ? (
            <View className="gap-1">
              {remote.en.map(line => (
                <Text key={line} style={EN} className="font-sans text-[16px] leading-6 text-fg">{line}</Text>
              ))}
              {(remote.fa ?? []).map(line => (
                <Text key={line} style={FA} className="font-sans text-[16px] leading-6 text-fg">{line}</Text>
              ))}
            </View>
          ) : (
            <>
              <View className="flex-row items-center gap-3">
                <Icon name="alert" size={22} color="#f0b429" />
                <View className="gap-1">
                  {NOTICE.warning.en.map(line => (
                    <Text key={line} style={EN} className="font-sans text-[15px] font-semibold text-fg">{line}</Text>
                  ))}
                </View>
              </View>
              <View className="gap-1">
                {NOTICE.warning.fa.map(line => (
                  <Text key={line} style={FA} className="font-sans text-[14px] leading-6 text-muted">{line}</Text>
                ))}
              </View>
              <View className="h-px bg-line" />
              <View className="gap-1">
                {NOTICE.body.en.map(line => (
                  <Text key={line} style={EN} className="font-sans text-[16px] leading-6 text-fg">{line}</Text>
                ))}
              </View>
              <View className="gap-1">
                {NOTICE.body.fa.map(line => (
                  <Text key={line} style={FA} className="font-sans text-[16px] leading-6 text-fg">{line}</Text>
                ))}
              </View>
            </>
          )}
          <View className="mt-1 flex-row items-center justify-end gap-6">
            <Text style={FA} className="font-sans text-sm text-muted">
              {remote ? (remote.link || '') : `${NOTICE.linkFa}: ${NOTICE.link}`}
            </Text>
            <Button variant="primary" size="lg" label={t('notice.continue')} autoFocus onPress={onContinue} />
          </View>
        </View>
      </View>
    </FocusScope>
  );
}
