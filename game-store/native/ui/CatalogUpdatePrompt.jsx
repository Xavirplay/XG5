// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later.
import {useState} from 'react';
import {FocusScope, Text, View} from '@ps5-react/core';
import {useT} from '../i18n/index.js';
import {catalogUpdate} from '../state/catalog.js';
import {formatBytes} from '../state/size.js';
import {Button} from './Button.jsx';
import {ProgressBar} from './ProgressBar.jsx';

/**
 * The question each launch opens with, after the video: keep the catalogue saved in the XG5 folder
 * on Homebrew, or fetch the newest one from GitHub. `onDone(updated)` tells the app to reload the
 * catalogue when it changed.
 */
export function CatalogUpdatePrompt({force = false, onDone}) {
  const t = useT();
  const [phase, setPhase] = useState('ask');
  const [progress, setProgress] = useState({percent: 0, size: 0});
  const close = updated => onDone(updated);
  const update = () => {
    setProgress({percent: 0, size: 0});
    setPhase('updating');
    catalogUpdate((fraction, size) => setProgress({percent: Math.round(fraction * 100), size: size || 0}), force).then(result => {
      if (result === 'updated' || result === 'current') { close(true); return; }
      setPhase(result === 'offline' ? 'offline' : 'failed');
    }, () => setPhase('failed'));
  };
  return (
    <FocusScope trap autoFocus onBack={() => { close(false); return true; }}>
      <View className="absolute inset-0 z-50 items-center justify-center bg-canvas/95">
        <View className="w-[860px] gap-5 rounded-xl border border-line bg-surface p-8">
          <Text className="font-sans text-2xl font-semibold text-fg">{t('catalog.promptTitle')}</Text>
          {phase === 'ask' ? (
            <>
              <Text className="w-[780px] font-sans text-base leading-7 text-muted">{t('catalog.promptDetail')}</Text>
              <View className="flex-row gap-3">
                <Button variant="primary" size="lg" label={t('catalog.promptUpdate')} autoFocus onPress={update} />
                <Button variant="outline" size="lg" label={t('catalog.promptLater')} onPress={() => close(false)} />
                <Button variant="ghost" size="lg" label={t('catalog.promptDismiss')} onPress={() => close(false)} />
              </View>
            </>
          ) : phase === 'updating' ? (
            <>
              <Text className="font-sans text-base text-muted">
                {t('catalog.promptUpdating', {percent: progress.percent, size: formatBytes(progress.size)})}
              </Text>
              <ProgressBar fraction={progress.percent / 100} width={780} active />
            </>
          ) : (
            <>
              <Text className="w-[780px] font-sans text-base leading-7 text-muted">
                {t(phase === 'offline' ? 'catalog.promptOffline' : 'catalog.promptFailed')}
              </Text>
              <Button variant="primary" size="lg" label={t('catalog.promptClose')} autoFocus onPress={() => close(false)} />
            </>
          )}
        </View>
      </View>
    </FocusScope>
  );
}
