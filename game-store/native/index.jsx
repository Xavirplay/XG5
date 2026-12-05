// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useCallback, useEffect, useState} from 'react';
import {AppRegistry, DeviceInfo, View, Text, FocusScope} from '@ps5-react/core';
import {LocaleProvider, applyRemoteStrings, useLocale, useT} from './i18n/index.js';
import {AppsScreen} from './apps/AppsScreen.jsx';
import {appGame, apps} from './state/apps.js';
import {BrowsePage} from './browse/BrowsePage.jsx';
import {DownloadsScreen} from './downloads/DownloadsScreen.jsx';
import {FilesScreen} from './files/FilesScreen.jsx';
import {GameScreen} from './game/index.jsx';
import {SearchScreen} from './search/index.jsx';
import {activeNotice, getGame, loadRemoteCatalog, loadRemoteConfig, onCatalogPromptRequest,
  onRestartPending, restartPendingNow, setNoticeVersion} from './state/catalog.js';
import {migrate} from './state/migrate.js';
import {startPresence} from './state/presence.js';
import {startScheduler} from './state/scheduler.js';
import {downloadQueue} from './state/downloads.js';
import {applySpeedLimit} from './state/speed-limit.js';
import {NavProvider, useIsImmersive, useNavActions, useNavState} from './state/nav.jsx';
import {StoreFreeze, StoreProvider} from './state/store.jsx';
import {Button} from './ui/Button.jsx';
import {Header} from './ui/Header.jsx';
import {SettingsScreen} from './ui/SettingsScreen.jsx';
import {Legend} from './ui/Legend.jsx';
import {Notice} from './ui/Notice.jsx';
import {CatalogUpdatePrompt} from './ui/CatalogUpdatePrompt.jsx';
import {RestartDialog} from './ui/RestartDialog.jsx';
import {UpdateDialog} from './ui/UpdateDialog.jsx';
import {VideoIntro} from './ui/VideoIntro.jsx';
import {useInterfaceHaptics} from './ui/haptics.js';
import {useInterfaceSounds} from './ui/sounds.js';
import {VERSION} from './version.js';

// First line the bundle writes: a log that lacks it never ran the bundle, and its version is what a
// crash report needs to be matched to a build.
console.log(`[startup] XG5 ${VERSION}`);

function Screen({screen}) {
  const {openGame, pop, push} = useNavActions();
  const openCard = game => openGame(game.id, `card:${game.id}`);
  if (screen.name === 'game') return <GameScreen game={getGame(screen.id)} download={screen.download} onBack={pop} onOpenGame={openCard} />;
  if (screen.name === 'downloads') return <DownloadsScreen onBack={pop} onOpenGame={openGame} />;
  if (screen.name === 'files') return <FilesScreen onBack={pop} />;
  if (screen.name === 'apps') {
    const app = screen.id ? apps().find(item => item.id === screen.id) : null;
    if (app) return <GameScreen game={appGame(app)} download={screen.download} onBack={pop} onOpenGame={openCard} />;
    return <AppsScreen onOpen={item => push({name: 'apps', id: item.id}, `apps:${item.id}`)} />;
  }
  if (screen.name === 'settings') return <SettingsScreen onBack={pop} />;
  return <SearchScreen onBack={pop} onOpenGame={openCard} />;
}

// Browse stays mounted under the other screens: remounting its ~400 nodes cost a 70 ms frame on
// every return. It is hidden while another screen is up and its scope is inert, so the D-pad
// cannot reach its stale (display: none) elements; its store view is frozen so search typing
// does not re-render it.
function BrowseLayer({shown}) {
  return (
    <View className={shown ? 'absolute inset-x-0 top-16 bottom-10' : 'absolute inset-x-0 top-16 bottom-10 hidden'}>
      <StoreFreeze frozen={!shown}>
        <FocusScope focusKey="page" autoFocus inert={!shown}>
          <BrowsePage />
        </FocusScope>
      </StoreFreeze>
    </View>
  );
}

// The library could not load: the whole app is its catalog, so there is nothing to show. The retry
// refetches the catalog without a relaunch.
function CatalogFailed({onRetry}) {
  const t = useT();
  return (
    <FocusScope autoFocus>
      <View className="flex-1 items-center justify-center gap-4 bg-canvas px-24">
        <Text className="text-center font-sans text-xl font-semibold tracking-tight text-fg">{t('catalog.start.title')}</Text>
        <Text className="text-center font-sans text-sm text-muted">{t('catalog.start.hint')}</Text>
        <View className="mt-2 flex-row gap-3">
          <Button variant="primary" size="lg" label={t('catalog.start.retry')} autoFocus onPress={onRetry} />
        </View>
      </View>
    </FocusScope>
  );
}

function App() {
  useInterfaceSounds();
  useInterfaceHaptics();
  // The saved download cap reaches the engine before the first download starts, not when Settings is
  // first opened.
  useEffect(() => { applySpeedLimit(); }, []);
  const [loaded, setLoaded] = useState(null);
  const [noticed, setNoticed] = useState(false);
  const [notice, setNotice] = useState(null);
  // The startup clip plays once per launch, over whatever is below it.
  const [intro, setIntro] = useState(true);
  // Set once Update catalogue has replaced the catalogue: the dialog has no way out but a restart.
  const [restart, setRestart] = useState(restartPendingNow());
  useEffect(() => onRestartPending(() => setRestart(true)), []);
  // The update question follows the startup clip, once per launch; L3 opens it again, forced.
  const [catalogPrompt, setCatalogPrompt] = useState(false);
  const [promptForce, setPromptForce] = useState(false);
  useEffect(() => onCatalogPromptRequest(force => { setPromptForce(force); setCatalogPrompt(true); }), []);
  const {top} = useNavState();
  const onBrowse = top.name === 'browse';
  const key = top.name === 'game' ? `game:${top.id}` : top.name;
  const immersive = useIsImmersive();
  const {rtl} = useLocale();
  // A breadcrumb per screen: the last line of a log that dies says where the person was.
  useEffect(() => { console.log(`[nav] ${key}`); }, [key]);
  useEffect(() => {
    let cancelled = false;
    // The PS5's libSceNet pool may not be ready on the first frame; a short delay
    // gives the runtime time to settle before the first Http.request.
    const id = setTimeout(() => {
      if (cancelled) return;
      migrate();
      // What the console is, in one line: a report's first question is which firmware and model ran
      // this build, and the device answers it only here.
      try {
        const info = DeviceInfo.get();
        console.log(`[boot] ${VERSION} model=${info.model || 'unknown'} firmware=${info.firmware || 'unknown'} `
          + `language=${info.language || 'unknown'} free=${info.freeMemory ?? 'unknown'}`);
      } catch (error) { console.log(`[boot] ${VERSION} device info unavailable: ${error.message}`); }
      // The catalog first, alone: it is what the store cannot open without, and its two files share
      // the engine's request queue. The text overrides and the notice follow it — they change
      // labels, not whether the store can open — and presence waits until both are done.
      setNoticeVersion(VERSION);
      // The owner's edits and text overrides come first: the catalogue is patched with them as it
      // loads, so a saved catalogue carries them on every later launch.
      loadRemoteConfig().then(config => {
        if (!cancelled) applyRemoteStrings(config.strings);
        console.log('[config] ready');
      }).catch(error => console.log(`[config] unavailable: ${error.message}`)).then(() => {
        if (cancelled) return;
        return loadRemoteCatalog().then(ok => {
          if (!cancelled) setLoaded(ok);
          console.log(ok ? '[catalog] ready' : '[catalog] unavailable; retry offered');
        }).catch(error => console.log(`[catalog] failed: ${error.message}`));
      }).then(() => {
        if (cancelled) return;
        setNotice(activeNotice());
        startPresence();
      });
      // The queue failing to build must not take the launch down; the panel shows the reason instead.
      try {
        const queue = downloadQueue();
        console.log(`[downloads] queue ready with ${queue.snapshot().length} jobs`);
        void queue.settlePackages?.();
        startScheduler(queue);
      } catch (error) { console.log(`[scheduler] not started: ${error.message}`); }
    }, 500);
    return () => { cancelled = true; clearTimeout(id); };
  }, []);
  const retry = useCallback(() => {
    setLoaded(null);
    loadRemoteCatalog().then(ok => setLoaded(ok));
  }, []);
  if (!noticed) {
    // The notice comes before the store: it says who the project is.
    return (
      <View className="w-screen h-screen bg-canvas">
        <Notice notice={notice} onContinue={() => setNoticed(true)} />
      </View>
    );
  }
  if (loaded === null) return <View className="w-screen h-screen bg-canvas" />;
  // Without a catalogue the video and the question still play: Update from GitHub can fetch one, and
  // Continue with Local then reports what is missing instead of hiding the choice.
  const overlayOnly = !loaded && (intro || catalogPrompt);
  const finishPrompt = updated => {
    setCatalogPrompt(false);
    if (!updated) return;
    setLoaded(null);
    loadRemoteConfig().then(config => applyRemoteStrings(config.strings)).catch(() => null)
      .then(() => loadRemoteCatalog()).then(ok => setLoaded(ok));
  };
  if (overlayOnly) {
    return (
      <View className="w-screen h-screen bg-canvas" style={{direction: rtl ? 'rtl' : 'ltr'}}>
        {intro ? <VideoIntro onDone={() => { setIntro(false); setPromptForce(false); setCatalogPrompt(true); }} /> : null}
        {catalogPrompt ? <CatalogUpdatePrompt force={promptForce} onDone={finishPrompt} /> : null}
      </View>
    );
  }
  if (!loaded) return <View className="w-screen h-screen bg-canvas"><CatalogFailed onRetry={retry} /></View>;
  // Screens swap instantly and their own blocks stagger in: a full-screen slide repaints the whole
  // screen every frame (about 19 ms of raster at 1080p on an M4, so 30 fps), while the staggered
  // blocks repaint only themselves.
  return (
    // Arabic, Urdu and Persian mirror every row and right-align every paragraph from here.
    <View className="w-screen h-screen bg-canvas" style={{direction: rtl ? 'rtl' : 'ltr'}}>
      <Header>
        {/* Every screen sits below the fixed header and above the hints: nothing overlays a page's
            ScrollView, which would cost its scroll copy. */}
        <BrowseLayer shown={onBrowse} />
        {onBrowse ? null : (
          // No background of its own: the root's canvas shows through, so a screen change does not
          // fill the whole screen twice. `screen` lets the header's Down return to where it was left.
          <View key={key} className={immersive ? 'absolute inset-0' : top.name === 'downloads' || top.name === 'files'
            ? 'absolute inset-x-0 top-16 bottom-0' : 'absolute inset-x-0 top-16 bottom-10'}>
            <FocusScope focusKey="screen">
              <Screen screen={top} />
            </FocusScope>
          </View>
        )}
        {immersive ? null : <Legend screen={top.name} />}
        <UpdateDialog />
      </Header>
      {intro && !catalogPrompt && !restart ? <VideoIntro onDone={() => { setIntro(false); setPromptForce(false); setCatalogPrompt(true); }} /> : null}
      {catalogPrompt && !restart ? <CatalogUpdatePrompt force={promptForce} onDone={finishPrompt} /> : null}
      {restart ? <RestartDialog /> : null}
    </View>
  );
}

AppRegistry.registerComponent('xg5', () => () => (
  <LocaleProvider>
    <StoreProvider>
      <NavProvider>
        <App />
      </NavProvider>
    </StoreProvider>
  </LocaleProvider>
));
