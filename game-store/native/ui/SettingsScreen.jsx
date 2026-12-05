// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {Fragment, useState} from 'react';
import {FocusScope, ScrollView, Text, View, useIsFocused} from '@ps5-react/core';
import {Linking} from '@ps5-react/core';
import {chooseLanguage, languageChoice, useT} from '../i18n/index.js';
import {catalogUpdate} from '../state/catalog.js';
import {setDeletePackages, useDeletePackages} from '../state/package-cleanup.js';
import {sendLogs} from '../state/log-upload.js';
import {setBackground, spawnProblem, useBackground} from '../state/background.js';
import {LIMITS, setSpeedLimit, useSpeedLimit} from '../state/speed-limit.js';
import {FocusRing} from './FocusRing.jsx';
import {Icon} from './Icon.jsx';
import {LEVELS, setVibrationLevel, useVibrationLevel} from './haptics.js';

// The two languages the app ships, in the order the header offers them.
const LANGUAGES = [{code: 'en', name: 'English'}, {code: 'fa', name: 'فارسی'}];

const LABEL = 'font-sans text-[23px] font-semibold text-fg';
const DETAIL = 'font-sans text-[21px] leading-7 text-muted';
const HEADING = 'px-3 font-sans text-[19px] font-semibold tracking-widest text-muted';

// One choice in a row of them: every value in view, the chosen one filled, so the D-pad walks the row.
function Segment({focusKey, label, chosen, wide, onPress}) {
  return (
    <View focusKey={focusKey} onPress={onPress}
      className={`relative h-[60px] items-center justify-center rounded-xl ${wide ? 'flex-[2]' : 'flex-1'} ${
        chosen ? 'bg-fg' : 'bg-surface-2'}`}>
      <FocusRing />
      <Text className={`font-sans text-[21px] font-semibold truncate ${chosen ? 'text-canvas' : 'text-muted'}`}>{label}</Text>
    </View>
  );
}

function Setting({title, detail, children}) {
  return (
    <View className="gap-2.5 px-3 pb-2.5 pt-1">
      <View className="gap-0.5">
        <Text className={LABEL}>{title}</Text>
        <Text className={DETAIL}>{detail}</Text>
      </View>
      <View className="flex-row gap-2.5">{children}</View>
    </View>
  );
}

function LanguageRow({code, name, chosen, onPress}) {
  const focused = useIsFocused();
  return (
    <View focusKey={`settings:language:${code}`} onPress={onPress}
      className={`relative w-[610px] flex-row items-center gap-3 rounded-xl px-4 py-2.5 ${
        chosen ? 'bg-fg' : focused ? 'bg-surface-2' : ''}`}>
      <FocusRing />
      <Text className={`flex-1 font-sans text-[21px] ${chosen ? 'text-canvas' : 'text-fg'}`}>{name}</Text>
      {chosen ? <Icon name="check" size={16} color="#000000" /> : null}
    </View>
  );
}

// The project's own page, opened in the console's browser like the report link: releases, the
// readme and the issues live there, and the repository is public so every console reaches it.
const GITHUB_URL = 'https://github.com/Xavirplay/XG5';

function GitHubRow() {
  const focused = useIsFocused();
  const open = () => {
    try {
      if (!Linking.openURL(GITHUB_URL)) throw new Error('The browser did not open.');
    } catch (error) {
      console.error(`github: ${error && error.message ? error.message : error}`);
    }
  };
  return (
    <View focusKey="settings:github" onPress={open}
      className={`relative w-[610px] flex-row items-center gap-3 rounded-xl px-4 py-2.5 ${focused ? 'bg-surface-2' : ''}`}>
      <FocusRing />
      <Text className="flex-1 font-sans text-[21px] text-fg">github.com/Xavirplay/XG5</Text>
      <Icon name="chevronRight" size={16} color="#a3a3ab" />
    </View>
  );
}

// Sends the console's own diagnostics to the store's log server, for the admin to read after the
// person reports a problem. The row's detail line becomes the failure's reason. The send outlives
// this row: leaving and returning remounts it and would otherwise start a second one beside the first.
let inflight = null;
function SendLogRow() {
  const t = useT();
  const [state, setState] = useState({busy: false, done: false, error: ''});
  const send = () => {
    inflight ??= sendLogs().finally(() => { inflight = null; });
    setState({busy: true, done: false, error: ''});
    inflight.then(
      () => setState({busy: false, done: true, error: ''}),
      error => setState({busy: false, done: false, error: `${t('settings.sendLogFailed')}: ${error.message}`}));
  };
  const label = state.busy ? t('settings.sendLogSending') : state.done ? t('settings.sendLogSent') : t('settings.sendLogButton');
  return (
    <Setting title={t('settings.sendLog')} detail={state.error || t('settings.sendLogDetail')}>
      <Segment focusKey="settings:sendLog" wide label={label} chosen={false} onPress={send} />
    </Setting>
  );
}

// The store's games and images are saved on the console at the first launch; this asks the host
// whether its copy changed and downloads only then. The row's detail line says what happened.
function UpdateCatalogRow() {
  const t = useT();
  const [state, setState] = useState({busy: false, result: ''});
  const run = () => {
    setState({busy: true, result: ''});
    catalogUpdate().then(
      result => setState({busy: false, result: t({
        updated: 'settings.catalogUpdated', current: 'settings.catalogCurrent', offline: 'settings.catalogOffline',
      }[result] || 'settings.catalogFailed')}),
      error => setState({busy: false, result: `${t('settings.catalogFailed')}: ${error.message}`}));
  };
  const label = state.busy ? t('settings.catalogChecking') : t('settings.catalogUpdate');
  return (
    <Setting title={t('settings.catalog')} detail={state.result || t('settings.catalogDetail')}>
      <Segment focusKey="settings:catalog" wide label={label} chosen={false} onPress={run} />
    </Setting>
  );
}

// A missing choice list must not take the screen (and with it the app) down: an empty row still
// renders its title and detail, and the person can leave with Circle.
const rows = list => (Array.isArray(list) ? list : []);

/** Download and controller settings, and the app's language. */
export function SettingsScreen({onBack}) {
  const t = useT();
  const limit = useSpeedLimit();
  const deletePackages = useDeletePackages();
  const background = useBackground();
  const vibration = useVibrationLevel();
  const language = languageChoice();
  return (
    <FocusScope autoFocus onBack={() => { onBack(); return true; }}>
      <View className="flex-1">
        <Text className="px-12 pb-7 pt-9 font-sans text-[36px] font-bold tracking-tight text-fg">{t('settings.title')}</Text>
        <ScrollView className="flex-1">
          <View className="flex-row gap-24 px-12">
            <View className="w-[830px] gap-1.5">
              <View className="flex-row items-center gap-3 px-3 pb-1 pt-3">
                <Icon name="download" size={26} color="#a3a3ab" />
                <Text className={HEADING}>{t('settings.downloads')}</Text>
              </View>
              <Setting title={t('settings.speedLimit')} detail={t('settings.speedLimitDetail')}>
                {rows(LIMITS).map(value => (
                  <Segment key={value} focusKey={`settings:speed:${value}`} wide={!value}
                    label={value ? String(value) : t('settings.speedUnlimited')}
                    chosen={value === limit} onPress={() => setSpeedLimit(value)} />
                ))}
              </Setting>
              <Setting title={t('settings.deletePackages')} detail={t('settings.deletePackagesDetail')}>
                {[true, false].map(on => (
                  <Segment key={String(on)} focusKey={`settings:packages:${on ? 'on' : 'off'}`}
                    label={t(on ? 'settings.on' : 'settings.off')}
                    chosen={on === deletePackages} onPress={() => setDeletePackages(on)} />
                ))}
              </Setting>
              <Setting title={t('settings.background')} detail={spawnProblem() || t('settings.backgroundDetail')}>
                {[true, false].map(on => (
                  <Segment key={String(on)} focusKey={`settings:background:${on ? 'on' : 'off'}`}
                    label={t(on ? 'settings.on' : 'settings.off')}
                    chosen={on === background} onPress={() => setBackground(on)} />
                ))}
              </Setting>
              <View className="flex-row items-center gap-3 px-3 pb-1 pt-4">
                <Text className={HEADING}>{t('settings.controller')}</Text>
              </View>
              <Setting title={t('settings.vibration')} detail={t('settings.vibrationDetail')}>
                {rows(LEVELS).map(level => (
                  <Segment key={level} focusKey={`settings:vibration:${level}`} wide={!level}
                    label={level ? `${level}%` : t('settings.vibrationOff')}
                    chosen={level === vibration} onPress={() => setVibrationLevel(level)} />
                ))}
              </Setting>
            </View>
            <View className="w-[650px] flex-1 gap-1.5">
              <View className="flex-row items-center gap-3 px-3 pb-1 pt-3">
                <Icon name="languages" size={26} color="#a3a3ab" />
                <View className="flex-1 gap-0.5">
                  <Text className={HEADING}>{t('settings.language')}</Text>
                  <Text className={DETAIL}>{t('settings.languageDetail')}</Text>
                </View>
              </View>
              {LANGUAGES.map(({code, name}) => (
                <LanguageRow key={code} code={code} name={name} chosen={code === language}
                  onPress={() => chooseLanguage(code)} />
              ))}
              <UpdateCatalogRow />
              <GitHubRow />
              <SendLogRow />
            </View>
          </View>
        </ScrollView>
      </View>
    </FocusScope>
  );
}
