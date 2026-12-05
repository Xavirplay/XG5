// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later.
import {BackHandler, FocusScope, Text, View} from '@ps5-react/core';
import {useT} from '../i18n/index.js';
import {Button} from './Button.jsx';

/**
 * Shown after Update catalogue has replaced the saved catalogue and cleared the image cache. It
 * cannot be closed: Circle and every action are swallowed until the app is restarted, which the one
 * button does (the launcher reopens it).
 */
export function RestartDialog() {
  const t = useT();
  return (
    <FocusScope trap autoFocus onBack={() => true} onAction={() => true}>
      <View className="absolute inset-0 z-50 items-center justify-center bg-canvas/95">
        <View className="w-[780px] gap-5 rounded-xl border border-line bg-surface p-8">
          <Text className="font-sans text-2xl font-semibold text-fg">{t('catalog.restartTitle')}</Text>
          <Text className="w-[700px] font-sans text-base text-muted">{t('catalog.restartDetail')}</Text>
          <Button variant="primary" size="lg" label={t('catalog.restartButton')} autoFocus
            onPress={() => BackHandler.exitApp({relaunch: true})} />
        </View>
      </View>
    </FocusScope>
  );
}
