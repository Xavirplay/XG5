// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useEffect, useState} from 'react';
import {FocusScope, ScrollView, Text, View} from '@ps5-react/core';
import {useT} from '../i18n/index.js';
import {appGame, apps, loadApps} from '../state/apps.js';
import {GameCard} from '../ui/GameCard.jsx';

// The Apps tab is the home grid with app cards: same card, same page behind it.
export function AppsScreen({onOpen}) {
  const t = useT();
  const [state, setState] = useState('loading');
  useEffect(() => {
    let live = true;
    loadApps().then(ok => { if (live) setState(ok ? 'ready' : 'failed'); });
    return () => { live = false; };
  }, []);
  return (
    <FocusScope focusKey="apps">
      <ScrollView className="h-full px-10 pb-8 pt-24">
        <Text className="font-sans text-xl font-semibold tracking-tight text-fg">{t('apps.title')}</Text>
        <View className="mt-4 gap-1">
          {state === 'loading' ? <Text className="font-sans text-[18px] text-muted">{t('apps.loading')}</Text> : null}
          {state === 'failed' ? <Text className="font-sans text-[18px] text-muted">{t('apps.failed')}</Text> : null}
          {state === 'ready' && !apps().length ? <Text className="font-sans text-[18px] text-muted">{t('apps.empty')}</Text> : null}
        </View>
        <View className="mt-6 flex-row flex-wrap gap-6">
          {state === 'ready' ? apps().map(app => (
            <GameCard key={app.id} game={appGame(app)} focusKey={`apps:${app.id}`} onPress={() => onOpen(app)} />
          )) : null}
        </View>
      </ScrollView>
    </FocusScope>
  );
}
