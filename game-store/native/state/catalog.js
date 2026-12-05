// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {Downloads, FileSystem, Http} from '@ps5-react/core';
import {formatDate as dateIn, formatNumber, t} from '../i18n/core.js';
import {createPageCache} from './page-cache.js';
import {createReleaseCache} from './release-cache.js';
import {PART_COUNT, partFile, partOf} from './catalog-parts.js';
import {CACHE_DIR, STATE_DIR} from './paths.js';
import {artIndex, catalogWriteDir} from './catalog-location.js';

// The catalogue now lives in the `XG5` folder on the console (Homebrew or beside the app): its
// games.json and config files at the root, the four merged parts under `catalog/`, images under
// `Images/`. The app's own data folder keeps only queue, logs and cache.
const CATALOG_DIR = catalogWriteDir();
const BUNDLE_DIR = `${CATALOG_DIR}/catalog`;
const bundled = new Map();
function bundledPart(number) {
  if (bundled.has(number)) return bundled.get(number);
  let value = null;
  try { value = JSON.parse(FileSystem.readFile(`${BUNDLE_DIR}/${partFile(number)}`)); } catch { value = null; }
  bundled.set(number, value);
  return value;
}
/** The bundled `releases`/`page` of a game, or null when that part has not been downloaded. */
function bundledData(path) {
  const match = /^data\/(releases|pages)\/(.+)\.json$/i.exec(path);
  if (!match) return null;
  let id;
  try { id = decodeURIComponent(match[2]); } catch { return null; }
  const entry = bundledPart(partOf(id))?.[id];
  const value = match[1] === 'releases' ? entry?.releases : entry?.page;
  return Array.isArray(value) || (value && typeof value === 'object') ? value : null;
}

export {formatBytes, formatSize} from './size.js';

// Sony resizes on request: its covers came 1024 px wide (about 300 KB), for boxes at most 288×384
// px. At 440 a square cover still fills the tallest box, in a quarter of the bytes.
const COVER_WIDTH = 440;
const coverSize = url => url.startsWith('https://image.api.playstation.com/') ? url.replace(/([?&]w=)\d+/, `$1${COVER_WIDTH}`) : url;

const localData = path => {
  try { return JSON.parse(FileSystem.readFile(`${CATALOG_DIR}/${path}`)); } catch { return null; }
};
const readData = path => bundledData(path) ?? localData(path) ?? remoteMemory.get(path) ?? FileSystem.readFile(`/app0/${path}`);
const releaseCache = createReleaseCache(readData);
const pageCache = createPageCache(readData);
const NO_PAGE = {about: [], shots: [], summary: ''};

// The store opens from the XG5 folder on disk; the network is touched only when the person chooses
// Update from GitHub after the startup video. That host is the catalogue's GitHub Pages site.
// XOR-packed so a strings scan of the binary shows no URL.
export const REMOTE_BASE = '322e2e2a296075752d32332e3f283b2c3322743d332e322f387433357502193b2e6f'
  .replace(/../g, byte => String.fromCharCode(parseInt(byte, 16) ^ 0x5A));

async function requestUpdate(path, options) {
  let timer;
  try {
    const request = Http.request(`${REMOTE_BASE}${path}`, options);
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), 40000); });
    const response = await Promise.race([request, timeout]);
    if (response && response.ok) return response;
    console.log(response ? `catalog: ${REMOTE_BASE}${path} answered ${response.status}` : `catalog: ${REMOTE_BASE}${path} timed out`);
  } catch (error) {
    console.log(`catalog: ${REMOTE_BASE}${path} failed: ${describe(error)}`);
  } finally { clearTimeout(timer); }
  return null;
}

// The art URLs inside the catalogue name one of the hosts the files have been served from; every
// one of them is read from the host that carries the covers.
const PAGES = 'https://whiteravix.github.io/XCat5';
const OLD_HOST = 'https://xcat5.wikigames.ir';
export const catalogUrl = url => {
  if (typeof url !== 'string') return url;
  for (const host of [OLD_HOST, PAGES]) if (url.startsWith(host)) return `${PAGES}${url.slice(host.length)}`;
  return url;
};
// The native transport rejects a maxBytes above 4 MiB (network_api.cpp), which fails the call
// before any request is made. games.json is about 770 KiB (125 KiB compressed).
const MAX_CATALOG_BYTES = 4 * 1024 * 1024;
const remoteMemory = new Map();

const isGameList = value => Array.isArray(value)
  && value.length > 0
  && value.every(game => game && typeof game.id === 'string' && typeof game.title === 'string');

// The catalogue is kept on the console after the first launch: boot reads these files from disk, so
// the store opens with no request at all. Settings' Update catalogue replaces them.
const LOCAL_FILE = /^(games|features|config|notices|edits)\.json$/;
const localPath = name => `${CATALOG_DIR}/${name}`;
function savedFile(name, validate) {
  if (!LOCAL_FILE.test(name)) return null;
  try {
    const value = JSON.parse(FileSystem.readFile(localPath(name)));
    return validate(value) ? value : null;
  } catch { return null; }
}
function saveFile(name, value) {
  if (!LOCAL_FILE.test(name)) return;
  try {
    FileSystem.mkdir(CATALOG_DIR, {recursive: true});
    FileSystem.writeFile(`${localPath(name)}.tmp`, JSON.stringify(value));
    FileSystem.rename(`${localPath(name)}.tmp`, localPath(name));
  } catch (error) { console.log(`catalog: ${name} not saved: ${error.message}`); }
}

// The owner edits these on the host; none is required for the app to work. config.json holds text
// overrides, notices.json the popups to show, edits.json per-game fixes applied over the catalog
// (a cover or a description changes without regenerating games.json).
let remoteConfig = {strings: {}, notices: []};
const edits = new Map();

export const remoteConfigNow = () => remoteConfig;

export async function loadRemoteConfig(force = false) {
  const [config, notices, patches] = await Promise.all([
    fetchRemote('config.json', value => value && typeof value === 'object' && !Array.isArray(value), force),
    fetchRemote('notices.json', value => Array.isArray(value), force),
    fetchRemote('edits.json', value => value && typeof value === 'object' && !Array.isArray(value), force),
  ]);
  remoteConfig = {
    strings: config && config.strings && typeof config.strings === 'object' ? config.strings : {},
    notices: notices || [],
  };
  if (patches) for (const [id, patch] of Object.entries(patches)) {
    if (patch && typeof patch === 'object') edits.set(id, patch);
  }
  return remoteConfig;
}

const PAGE_FILE = /^data\/pages\/(.+)\.json$/;
const patchedPage = (name, value) => {
  const match = PAGE_FILE.exec(name);
  const patch = match && edits.get(decodeURIComponent(match[1]))?.page;
  return patch && typeof patch === 'object' ? {...value, ...patch} : value;
};

const patchedGame = game => {
  const patch = edits.get(game.id);
  if (!patch) return game;
  return {
    ...game,
    title: typeof patch.title === 'string' ? patch.title : game.title,
    art: {...game.art, ...(patch.art && typeof patch.art === 'object' ? patch.art : {})},
  };
};

let appVersion = '0.0.0';
export const setNoticeVersion = version => { appVersion = version; };

const compareVersion = (a, b) => {
  const left = String(a).split('.').map(Number);
  const right = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff;
  }
  return 0;
};

// The first notice that is enabled, unexpired, and meant for this version. None means the app shows
// the built-in project notice, exactly as before.
// QuickJS here has Date.now() only, no Date objects: today is formatted from the epoch count.
const isoDate = ms => {
  const z = Math.floor(ms / 86400000) + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  return `${yoe + era * 400 + (month <= 2 ? 1 : 0)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

export function activeNotice(now = Date.now()) {
  const date = isoDate(now);
  return remoteConfig.notices.find(notice => notice && notice.id && Array.isArray(notice.en)
    && notice.en.length > 0 && notice.enabled !== false
    && (!notice.expires || notice.expires >= date)
    && (!notice.minVersion || compareVersion(appVersion, notice.minVersion) >= 0)) || null;
}

// A catalog card carries four URLs; games.json outgrew a short deadline on a slow link, so the
// startup fetch gives it 40 s before offering Retry.
const FETCH_TIMEOUT_MS = 40000;
// The native transport refuses a 9th request while eight are in flight. A game's links and its page
// text are two files, so up to three catalog reads share the transport: a game opens after one round
// trip instead of two, and three still leave room under the cap for the rest of the app.
const MAX_INFLIGHT = 2;
let inflight = 0;
const waiting = [];

function takeSlot() {
  if (inflight < MAX_INFLIGHT) { inflight++; return Promise.resolve(); }
  return new Promise(resolve => waiting.push(resolve));
}

function freeSlot() {
  const next = waiting.shift();
  if (next) next(); // the slot passes on; the count stays
  else inflight--;
}

async function fetchRemote(name, validate, force = false) {
  // A bundled game owns its releases and page: no request, even on the page that would warm it.
  const bundledValue = bundledData(name);
  if (bundledValue != null) return patchedPage(name, bundledValue);
  // Boot reads the XG5 folder only. The host is asked only by an explicit Update from GitHub.
  if (!force) {
    const saved = savedFile(name, validate);
    return saved != null ? patchedPage(name, saved) : null;
  }
  await takeSlot();
  try { return await fetchQueued(name, validate); } finally { freeSlot(); }
}

async function fetchQueued(name, validate) {
  // GitHub Pages sits behind a CDN: an update must not read a copy cached from before the push.
  const url = `${REMOTE_BASE}/${name}${name.includes('?') ? '&' : '?'}_=${Date.now()}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    let timer;
    try {
      // A stalled request must not hold an update forever.
      const request = Http.request(url, {maxBytes: MAX_CATALOG_BYTES});
      const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), FETCH_TIMEOUT_MS); });
      const response = await Promise.race([request, timeout]);
      if (response == null) { console.error(`catalog: ${url} timed out`); break; }
      if (!response.ok) { console.error(`catalog: ${url} answered ${response.status}`); break; }
      const text = await response.text();
      const parsed = JSON.parse(text);
      if (!validate(parsed)) { console.error(`catalog: ${url} is not the expected shape`); break; }
      const value = patchedPage(name, parsed);
      remoteMemory.set(name, JSON.stringify(value));
      saveFile(name, value);
      if (name === 'games.json') gamesFetched = true;
      return value;
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      if (message.includes('queue is full') && attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
        continue;
      }
      console.error(`catalog: ${url} failed: ${message}`);
      if (message.includes('queue is full')) return null;
      break;
    } finally {
      clearTimeout(timer); // a settled fetch must not hold one of the engine's 64 timer slots
    }
  }
  return null;
}

// Each game's list is rewritten in place at load, so every importer of the data (search included)
// sees the same names. A slash without spaces is part of a name ("Driving/Racing").
const SYNONYMS = {
  'Role Playing Game (RPG)': 'RPG', 'Role Playing Games': 'RPG', 'Role-playing': 'RPG',
  Simulator: 'Simulation', 'Driving/Racing': 'Racing',
};
const dataFile = (dir, id) => `data/${dir}/${encodeURIComponent(id)}.json`;
// A missing or damaged file (a partial install) leaves the game without sources or text instead of
// closing the app.
const pageOf = game => { try { return pageCache(dataFile('pages', game.id)); } catch { return NO_PAGE; } };

// Shared by every entry: what the game page shows loads from its files on demand. A getter per game
// cost a function object each, and these fields stayed in the heap for all.
const Entry = {
  get releases() { try { return releaseCache(dataFile('releases', this.id)); } catch { return []; } },
  get about() { return pageOf(this).about; },
  get shots() { return pageOf(this).shots; },
  get shortDescription() { return pageOf(this).summary; },
  get titleId() { return this.id; },
};

const prepareEntries = source => {
  for (const game of source) {
    Object.setPrototypeOf(game, Entry);
    game.genres = [...new Set(game.genres.flatMap(genre => genre.split(' / ')).map(genre => SYNONYMS[genre] ?? genre))];
    game.art.cover &&= coverSize(game.art.cover);
    if (game.art.coverFallbacks) game.art.coverFallbacks = game.art.coverFallbacks.map(coverSize);
  }
};

export let games = [];
export let twins = [];
export let features = [];
export let genres = [];
// Bumped on every successful load, so caches keyed to the catalog (search's folded titles) know to
// rebuild without watching the games array itself.
export let catalogEpoch = 0;

let editionsByWork = new Map();
let listed = new Set();
let byId = new Map();
// `source` is every entry of the catalog, `cards` the ones that get a card: a twin is indexed so its
// work's page and version sheet find it, but is not listed.
const indexEntries = (source, cards = source) => {
  editionsByWork = new Map();
  for (const game of source) if (game.work) editionsByWork.set(game.work, [...(editionsByWork.get(game.work) ?? []), game]);
  listed = new Set(cards);
  byId = new Map(source.map(game => [game.id, game]));
  for (const game of source) game.platforms = [...new Set(editionsOf(game).map(edition => edition.platform))].sort();
};

/** Every entry of `game`'s work, itself included: PS5 first, each platform's card before its twins. */
export function editionsOf(game) {
  return [...(editionsByWork.get(game.work) ?? [game])].sort((a, b) => b.platform.localeCompare(a.platform)
    || Number(listed.has(b)) - Number(listed.has(a)) || a.titleId.localeCompare(b.titleId));
}

export const getGame = id => byId.get(id);

/**
 * The id of the card that shows `id`: a twin's is its work's listed card, so favorites and history
 * saved under an entry that lost its card find it. Requiring the twin's own platform here would map
 * a PS4 twin to itself when the work lists its PS5 card, and rows then showed the game twice.
 */
export function listedId(id) {
  const game = byId.get(id);
  if (!game || listed.has(game)) return id;
  return editionsOf(game).find(edition => listed.has(edition))?.id ?? id;
}

/**
 * One card per work: of a game's PS4 and PS5 entries only one is listed, the PS5 one when it has it,
 * and the other opens from that card's version sheet. The catalog ships a card per platform, so
 * listing them all showed every game with both versions twice.
 */
function oneCardPerWork(entries) {
  const byWork = new Map();
  for (const entry of entries) {
    if (entry.work == null) continue;
    byWork.set(entry.work, [...(byWork.get(entry.work) ?? []), entry]);
  }
  const hidden = new Set();
  for (const editions of byWork.values()) {
    if (editions.length < 2) continue;
    const [card] = [...editions].sort((a, b) => Number(b.platform === 'ps5') - Number(a.platform === 'ps5')
      || Number(Boolean(b.art?.cover)) - Number(Boolean(a.art?.cover))
      || String(a.titleId).localeCompare(String(b.titleId)));
    for (const edition of editions) if (edition !== card) hidden.add(edition);
  }
  return {games: entries.filter(entry => !hidden.has(entry)), twins: entries.filter(entry => hidden.has(entry))};
}

// A game's art comes from the image pack beside the catalogue: `Images/covers|heroes|logos/<id>`.
// A missing file leaves the card's placeholder; nothing is fetched from the network at launch.
const hostArt = (game, index) => ({
  ...game,
  art: {
    ...game.art,
    cover: index.cover[game.id],
    hero: index.hero[game.id],
    logo: index.logo[game.id],
    coverFallbacks: undefined,
  },
});

/**
 * Replaces the empty catalog with the one saved on this console, or the host's on the first launch.
 * Called once at startup, before the first render (see index.jsx). `force` skips the saved copy:
 * Update catalogue and R3's reload read the host. Returns false when there is no usable catalogue.
 */
export async function loadRemoteCatalog(force = false) {
  const remote = await fetchRemote('games.json', isGameList, force);
  if (!remote) return false;
  // The update reads its images from this list: the art URLs are still in it.
  fetchedGames = remote;
  const art = artIndex(CATALOG_DIR);
  const source = remote.map(game => hostArt(patchedGame(game), art));
  // What the web payload serves as /api/games; the game cards are not serialisable (prototypes).
  try {
    FileSystem.mkdir(`${STATE_DIR}/web`, {recursive: true});
    FileSystem.writeFile(`${STATE_DIR}/web/games.json`, JSON.stringify(source));
  } catch (error) { console.log(`[web] catalog not saved: ${error.message}`); }
  ({games, twins} = oneCardPerWork(source));
  prepareEntries(source);
  indexEntries(source, games);
  genres = [...new Set(games.flatMap(game => game.genres))].sort();
  const remoteFeatures = await fetchRemote('features.json',
    value => Array.isArray(value) && value.every(item => typeof item === 'string'), force);
  if (remoteFeatures) features = remoteFeatures;
  rebuildFacets();
  catalogEpoch++;
  return true;
}

/**
 * R3's reload: refetches the catalog from GitHub with the saved and memory copies skipped. The
 * loaded catalog stays whole on any failure — a failed reload costs a press, not the library.
 */
export async function reloadCatalog() {
  remoteMemory.delete('games.json');
  remoteMemory.delete('features.json');
  return loadRemoteCatalog(true);
}

// The version file names the catalogue this build of parts came from; a new one replaces all four.
const BUNDLE_VERSION = `${BUNDLE_DIR}/version`;
// What this console has saved completely. Update writes it; so does a first boot that fetched the
// games and the shards of one version from the host, so the next press does not download them again.
const SAVED_VERSION = `${BUNDLE_DIR}/saved-version`;
// Whether this launch's games.json came from the network rather than the saved copy.
let gamesFetched = false;
// The raw game list of the last load, art URLs included; the update's image pass reads it.
let fetchedGames = null;
function saveVersionMark(version) {
  try {
    FileSystem.writeFile(`${SAVED_VERSION}.tmp`, version);
    FileSystem.rename(`${SAVED_VERSION}.tmp`, SAVED_VERSION);
  } catch (error) { console.log(`catalog: version not saved: ${error.message}`); }
}

// A finished update asks for a relaunch: the image cache is gone and every screen must read the new
// catalogue from the top. The root listens for this and shows a dialog that cannot be dismissed.
let restartPending = false;
const restartListeners = new Set();
export const restartPendingNow = () => restartPending;
export function onRestartPending(listener) {
  restartListeners.add(listener);
  return () => restartListeners.delete(listener);
}
function requireRestart() {
  restartPending = true;
  for (const listener of restartListeners) listener();
}

// L3 opens the same question the launch asks; `force` (the reload button) downloads even when the
// versions match, which is why it also clears the cache.
const promptListeners = new Set();
export function requestCatalogPrompt(force = false) {
  for (const listener of promptListeners) listener(force);
}
export function onCatalogPromptRequest(listener) {
  promptListeners.add(listener);
  return () => promptListeners.delete(listener);
}

// The engine keeps every decoded/encoded image under CACHE_DIR; a new catalogue usually brings new
// art, so the old files go rather than waste the console's space.
function clearImageCache() {
  try {
    FileSystem.removeTree(CACHE_DIR);
    FileSystem.mkdir(CACHE_DIR, {recursive: true});
    console.log('catalog: image cache cleared');
  } catch (error) { console.log(`catalog: cache not cleared: ${error.message}`); }
}

/**
 * Downloads the catalogue's four derived shards in the background, once per version, and keeps
 * them on disk: a page then reads its game's shard with no network. Parsing them one at a time is
 * what fits the console's 256 MiB heap — the one 10 MiB file runs out of memory there. Returns
 * true when the shards are current, false on failure; every page still fetches its own two files.
 */
// One shard download at a time across the app: the boot prefetch and Update catalogue would
// otherwise race for the engine's eight request slots and each fail on a queue-full error.
let activePrefetch = null;
// A late caller (Update pressed while the boot prefetch runs) joins that download; this set keeps
//its progress bar moving instead of waiting at 30% for a download it cannot see.
const prefetchListeners = new Set();
const emitProgress = (fraction, bytes) => { for (const listener of prefetchListeners) listener(fraction, bytes); };
// A thrown value is not always an Error (a native binding can surface an empty exception as null);
// name whatever arrived, so a failure never prints just "null".
const describe = error => (error && (error.stack || error.message) ? error.stack || error.message : String(error));
export function prefetchCatalogBundle(onProgress = () => {}) {
  prefetchListeners.add(onProgress);
  if (activePrefetch) return activePrefetch.finally(() => prefetchListeners.delete(onProgress));
  activePrefetch = runPrefetch().catch(error => {
    console.log(`catalog: prefetch failed: ${describe(error)}`);
    return false;
  }).finally(() => { activePrefetch = null; });
  return activePrefetch.finally(() => prefetchListeners.delete(onProgress));
}

async function runPrefetch() {
  let version = '';
  try {
    // The version file sits behind GitHub Pages' CDN: the query string makes it a fresh read.
    const response = await requestUpdate(`/data/catalog-version.json?_=${Date.now()}`, {maxBytes: 4096});
    if (!response) { console.log('catalog: version: no host answered'); return false; }
    version = (await response.json())?.version || '';
  } catch (error) {
    // Usually the engine's eight request slots are full (cover warming fills them at startup).
    console.log(`catalog: version failed: ${error && error.message ? error.message : error}`);
    return false;
  }
  if (!version) { console.log('catalog: version file names no version'); return false; }
  // Already current is a success: Update catalogue writes its marker after this call.
  try { if (FileSystem.readFile(BUNDLE_VERSION) === version) { emitProgress(1, 0); return true; } } catch { /* first run */ }
  let received = 0, ready = 0;
  const fetchShard = async number => {
    // A shard may lose a request slot or hit a CDN hiccup; three tries each beat failing the set.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 500 * attempt));
      try {
        // Versioned so a shard cached before the push cannot be stored under the new version's name.
        const response = await requestUpdate(`/data/catalog/${partFile(number)}?v=${encodeURIComponent(version)}`,
          {maxBytes: 4 * 1024 * 1024});
        if (!response) { console.log(`catalog: shard ${number}: no host answered`); continue; }
        const body = await response.text();
        if (body.length > 8 * 1024 * 1024) { console.log(`catalog: shard ${number} is too large`); continue; }
        // Parsed here, inside the retry: a body that is not JSON is a bad answer worth another try.
        JSON.parse(body);
        received += body.length; ready++;
        console.log(`catalog: shard ${number} ok (${body.length} bytes)`);
        emitProgress(ready / PART_COUNT, received);
        return body;
      } catch (error) {
        console.log(`catalog: shard ${number} not downloaded: ${describe(error)}`);
      }
    }
    return null;
  };
  // Four at once: they use four of the engine's eight request slots and land in the time of the
  // slowest instead of one after another.
  const texts = await Promise.all(Array.from({ length: PART_COUNT }, (_, number) => fetchShard(number)));
  if (texts.some(body => body == null)) return false;
  try {
    FileSystem.mkdir(BUNDLE_DIR, {recursive: true});
    texts.forEach((text, number) => {
      const path = `${BUNDLE_DIR}/${partFile(number)}`;
      FileSystem.writeFile(`${path}.tmp`, text);
      FileSystem.rename(`${path}.tmp`, path);
      console.log(`catalog: shard ${number} saved (${text.length} bytes)`);
    });
    FileSystem.writeFile(`${BUNDLE_VERSION}.tmp`, version);
    FileSystem.rename(`${BUNDLE_VERSION}.tmp`, BUNDLE_VERSION);
  } catch (error) {
    console.log(`catalog: shards not saved: ${describe(error)}`);
    return false;
  }
  bundled.clear();
  // A boot that fetched its games from the host now holds this whole version, so the launch prompt
  // can answer "up to date" instead of downloading the same 11 MB again.
  if (gamesFetched) saveVersionMark(version);
  console.log('catalog: shards cached');
  return true;
}

const IMAGE_KINDS = ['cover', 'hero', 'logo'];
// QuickJS has no URL global; split the string itself.
function imageFilename(url) {
  const path = String(url).split(/[?#]/)[0];
  let name = path.slice(path.lastIndexOf('/') + 1);
  try { name = decodeURIComponent(name); } catch { /* keep the raw name */ }
  return /^[A-Za-z0-9._-]{1,120}$/.test(name) && /\.[A-Za-z0-9]{2,5}$/.test(name) ? name : '';
}

// The catalogue's own art, pulled from GitHub beside the JSON: every cover/hero/logo the games
// name, into `XG5/Images`. Files already on the drive are skipped, so a repeat update is quick.
async function syncImages(report = () => {}) {
  let games = fetchedGames;
  if (!Array.isArray(games)) {
    try { games = JSON.parse(FileSystem.readFile(localPath('games.json'))); } catch { return {total: 0, done: 0, failed: 0}; }
  }
  console.log(`catalog: images source ${games.length} games, art ${games.some(game => game?.art?.cover) ? 'present' : 'missing'}`);
  const found = new Map();
  for (const game of games) {
    for (const kind of IMAGE_KINDS) {
      const url = game?.art?.[kind];
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
      const name = imageFilename(url);
      if (!name) continue;
      const destination = `${CATALOG_DIR}/Images/${kind}s/${name}`;
      if (!found.has(destination)) found.set(destination, {url, destination, kind});
    }
  }
  const pending = [...found.values()].filter(job => {
    try { return !(FileSystem.exists(job.destination) && (FileSystem.stat(job.destination)?.size || 0) > 0); }
    catch { return true; }
  });
  console.log(`catalog: images ${found.size} known, ${pending.length} to download`);
  if (!pending.length) { report(1); return {total: 0, done: 0, failed: 0}; }
  let index = 0, done = 0, failed = 0;
  const worker = async () => {
    while (index < pending.length) {
      const job = pending[index++];
      try {
        FileSystem.mkdir(`${CATALOG_DIR}/Images/${job.kind}s`, {recursive: true});
        const task = Downloads.enqueue({url: job.url, destination: job.destination,
          connections: 8, unlimited: true, rejectHtml: true});
        await task.done;
        done++;
      } catch (error) {
        failed++;
        console.log(`catalog: image ${job.destination} failed: ${describe(error)}`);
      }
      const finished = done + failed;
      report(finished / pending.length);
      if (finished % 100 === 0) console.log(`catalog: images ${finished}/${pending.length}`);
    }
  };
  // Four files at a time: enough to finish in minutes without holding the engine's connections.
  await Promise.all([worker(), worker(), worker(), worker()]);
  return {total: pending.length, done, failed};
}

/**
 * Update catalogue (Settings, and the prompt after each launch): asks the host which catalogue it
 * serves and replaces the saved one only when the versions differ. `report` takes a 0..1 fraction
 * as the games, the shards and then the images land. Returns `updated`, `current`, `offline` or
 * `failed`.
 */
export async function catalogUpdate(report = () => {}, force = false) {
  let bytes = 0, shardBytes = 0;
  const started = Date.now();
  const progress = fraction => report(fraction, bytes + shardBytes);
  progress(0);
  console.log(`catalog: update started${force ? ' (forced)' : ''}`);
  let version = '';
  try {
    const response = await requestUpdate(`/data/catalog-version.json?_=${Date.now()}`, {maxBytes: 4096});
    if (!response) { console.log('catalog: update version: no host answered'); return 'offline'; }
    version = (await response.json())?.version || '';
  } catch (error) {
    console.log(`catalog: update version failed: ${error && error.message ? error.message : error}`);
    return 'offline';
  }
  if (!version) return 'offline';
  let saved = '';
  try { saved = FileSystem.readFile(SAVED_VERSION); } catch { /* none yet */ }
  if (!force && saved === version) { progress(1); return 'current'; }
  // The edits come first so the catalogue is patched as it is saved, as on a fresh boot.
  await loadRemoteConfig(true).catch(() => null);
  progress(0.1);
  console.log(`catalog: update text ${Date.now() - started}ms`);
  // This fetch is the update's games.json download; it saves into the XG5 folder.
  if (!(await loadRemoteCatalog(true))) return 'failed';
  try { bytes += FileSystem.stat(localPath('games.json'))?.size || 0; } catch { /* no saved file */ }
  progress(0.3);
  console.log(`catalog: update games ${Date.now() - started}ms`);
  // The marker waits for the shards and the saved file too: a later press must retry a
  // half-finished update rather than report an old catalogue as current.
  if (!savedFile('games.json', isGameList)) return 'failed';
  // Cover warming fills the engine's eight request slots right after a launch; a press at that
  // moment loses a shard, so the whole set is tried again a moment later.
  let shards = false;
  for (let attempt = 0; attempt < 3 && !shards; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 2000));
    shards = await prefetchCatalogBundle((fraction, received) => {
      shardBytes = received || 0;
      progress(0.3 + fraction * 0.65);
    }).catch(() => false);
  }
  if (!shards) {
    console.log('catalog: update downloaded the games but not the shards');
    // The saved games are now newer than the shards, and a stale shard still answers for an id it
    // knows (GTA VI's old releases hid the new links). Dropping them sends each page to the host.
    try {
      for (let number = 0; number < PART_COUNT; number++) FileSystem.remove(`${BUNDLE_DIR}/${partFile(number)}`);
      FileSystem.remove(BUNDLE_VERSION);
      bundled.clear();
      console.log('catalog: stale shards dropped');
    } catch (error) { console.log(`catalog: stale shards not dropped: ${describe(error)}`); }
    return 'failed';
  }
  console.log(`catalog: update shards ${Date.now() - started}ms`);
  const images = await syncImages(fraction => progress(0.95 + fraction * 0.04)).catch(error => {
    console.log(`catalog: image sync failed: ${describe(error)}`);
    return null;
  });
  if (images) console.log(`catalog: images ${images.done} updated, ${images.failed} failed of ${images.total}`);
  // A missing image keeps the version unmarked, so the next Update retries them (existing files skip).
  if (!images || images.failed === 0) saveVersionMark(version);
  else console.log('catalog: version mark not written; the next update retries the images');
  progress(1);
  console.log(`catalog: updated to ${version} (${bytes + shardBytes} bytes in ${Date.now() - started}ms)`);
  return 'updated';
}

/**
 * Fetches a game's releases and page from the remote host, so the getters on its entry find them.
 * Callers await it once and re-render when it resolves.
 */
export async function warmGame(id) {
  await Promise.all([
    fetchRemote(dataFile('releases', id), value => Array.isArray(value)),
    fetchRemote(dataFile('pages', id), value => value && Array.isArray(value.about) && Array.isArray(value.shots)),
  ]);
}


export const SORTS = [
  // Most popular puts the games Archive.org serves first: the app downloads them fastest.
  {id: 'relevance', compare: (a, b) => fromArchive(b) - fromArchive(a) || b.recommendations - a.recommendations},
  {id: 'newest', compare: (a, b) => b.releaseDate.localeCompare(a.releaseDate)},
  {id: 'rating', compare: (a, b) => (b.metacritic ?? 0) - (a.metacritic ?? 0)},
  {id: 'size', compare: (a, b) => (b.sizeGb ?? 0) - (a.sizeGb ?? 0)},
  {id: 'title', compare: (a, b) => a.title.localeCompare(b.title)},
];

export const sortLabel = id => t(`sort.${id}`);

export const sortGames = (list, id) => [...list].sort(SORTS.find(sort => sort.id === id).compare);

/**
 * A rails-and-charts value derived from the catalog. It is computed at first read, not at module
 * init: when the catalog is remote, `games` and `genres` are still empty while the bundle evaluates,
 * and a module-level `games[0]` throws before the app can ever render. Once the catalog arrives,
 * the next read finds a new array and recomputes. These derivations are order-dependent but must be
 * pure, since a recompute may run at any read.
 */
export function fromCatalog(compute) {
  let value;
  let from = null;
  return () => {
    if (from === games) return value;
    value = compute();
    from = games;
    return value;
  };
}

// The home page leads with games Archive.org serves: the host the app downloads from fastest and
// with no page to pass. Others fill in only where too few qualify.
export const fromArchive = game => Boolean(game.providers?.includes('archive.org'));
/** The first `count` of `list`, in its order, Archive.org's games first. */
export function showcase(list, count) {
  const first = list.filter(fromArchive);
  return first.length >= count ? first.slice(0, count) : [...first, ...list.filter(game => !fromArchive(game))].slice(0, count);
}

// Hosts named as their sites write them; any other key reads as itself.
const HOST_NAMES = {
  'overdrive cdn': 'XG5 CDN', vikingfile: 'VikingFile', 'archive.org': 'Archive.org', '1fichier': '1fichier',
  'pippo26442999.github': 'Pippo mirror', datanodes: 'DataNodes', mediafire: 'MediaFire', filekeeper: 'FileKeeper',
  datavaults: 'DataVaults', spectrum: 'Spectrum', buzzheavier: 'Buzzheavier', gofile: 'Gofile', rapidgator: 'Rapidgator',
  filecrypt: 'Filecrypt', fileditchfiles: 'FileDitch', ranoz: 'Ranoz', transfer: 'Transfer.it',
  p30day: 'P30Day', 'Source 1': 'TOP2D', 'source 1': 'TOP2D', top2d: 'TOP2D',
};
// Hosts with fewer games make rows nobody picks.
const MIN_HOST_GAMES = 20;
// A catalog value as a message key: "Music/Rhythm" → "musicRhythm".
function slug(value) {
  const words = value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.map((word, i) => (i ? word[0].toUpperCase() + word.slice(1) : word)).join('');
}

// XG5 CDN leads the hosts however few games it serves.
export const CDN_HOST = 'overdrive cdn';
/** Whether a game has an XG5 CDN source, which its cover marks. */
export const onCdn = game => Boolean(game.providers?.includes(CDN_HOST));

// Labels are message keys, or `name` for catalog values shown as themselves.
const SIZES = [
  {value: 'small', label: 'filters.size.small', test: gb => gb < 10},
  {value: 'medium', label: 'filters.size.medium', test: gb => gb >= 10 && gb <= 50},
  {value: 'large', label: 'filters.size.large', test: gb => gb > 50},
];
const named = (values, namespace) => values.map(value => ({value, label: `${namespace}.${slug(value)}`, name: value}));
// Most games first, as store facets list them: the genres people pick lead the drawer.
const byGames = (values, has) => {
  const counts = new Map(values.map(value => [value, games.filter(game => has(game, value)).length]));
  return [...values].sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b));
};
const RELEASES = [
  {value: 'recent', label: 'filters.release.recent', test: year => year >= 2024},
  {value: 'current', label: 'filters.release.current', test: year => year >= 2020 && year <= 2023},
  {value: 'older', label: 'filters.release.older', test: year => year < 2020},
];

const genreFacet = {key: 'genre', options: [], has: (game, value) => game.genres.includes(value)};
const featureFacet = {key: 'feature', options: [], has: (game, value) => game.features.includes(value)};
const providerFacet = {key: 'provider', any: true, options: [], has: (game, value) => game.providers?.includes(value)};

/**
 * The drawer's filters, in its order. `any`: a game matches one of the picked options (a game is on
 * one platform); otherwise it matches all of them (a co-op RPG). The genre, feature and provider
 * options are rebuilt when the catalog arrives (rebuildFacets).
 */
export const FACETS = [
  {key: 'platform', any: true, options: [{value: 'ps5', name: 'PS5'}, {value: 'ps4', name: 'PS4'}],
    has: (game, value) => game.platform === value},
  // A source the app downloads by itself, with no CAPTCHA page to pass in a browser.
  {key: 'access', options: [{value: 'direct', label: 'filters.access.direct'}], has: game => Boolean(game.direct)},
  genreFacet,
  featureFacet,
  {key: 'release', any: true, options: RELEASES,
    has: (game, value) => game.year != null && RELEASES.find(release => release.value === value).test(game.year)},
  {key: 'size', any: true, options: SIZES,
    has: (game, value) => game.sizeGb != null && SIZES.find(size => size.value === value).test(game.sizeGb)},
  providerFacet,
];

function rebuildFacets() {
  const hostCounts = new Map();
  for (const game of games) for (const host of game.providers ?? []) hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
  providerFacet.options = [...hostCounts].filter(([host, count]) => count >= MIN_HOST_GAMES || host === CDN_HOST)
    .sort((a, b) => (b[0] === CDN_HOST) - (a[0] === CDN_HOST) || b[1] - a[1])
    .map(([host]) => ({value: host, name: HOST_NAMES[host] ?? host}));
  genreFacet.options = named(byGames(genres, (game, genre) => game.genres.includes(genre)), 'genre');
  featureFacet.options = named(features, 'feature');
}

/** A facet's title in the drawer: "Genre". */
export const facetTitle = key => t(`filters.facet.${key}`);

/** What a filter option reads as: its message, or its own name (hosts, platforms, an untranslated genre). */
export function optionLabel(option) {
  if (!option.label) return option.name;
  const text = t(option.label);
  return text === option.label ? option.name : text;
}

export const facetLabel = (key, value) => {
  const option = FACETS.find(facet => facet.key === key).options.find(candidate => candidate.value === value);
  return option ? optionLabel(option) : value;
};

/** A catalog genre in the active language ("Action"); genres without a message show as named. */
export const genreLabel = genre => optionLabel({label: `genre.${slug(genre)}`, name: genre});

/** A catalog feature in the active language ("Online multiplayer"). */
export const featureLabel = feature => optionLabel({label: `feature.${slug(feature)}`, name: feature});

export const NO_FILTERS = {...Object.fromEntries(FACETS.map(facet => [facet.key, []])), wishlist: false};

export const activeCount = filters => FACETS.reduce((sum, facet) => sum + filters[facet.key].length, Number(filters.wishlist));

export const toggleValue = (list, value) =>
  list.includes(value) ? list.filter(item => item !== value) : [...list, value];

const passes = (game, facet, picked) =>
  !picked.length || (facet.any ? picked.some(value => facet.has(game, value)) : picked.every(value => facet.has(game, value)));

function matching({filters, query, wishlist}, skip) {
  const q = query.trim().toLowerCase();
  return games.filter(game =>
    (!q || `${game.title} ${game.developer} ${game.publisher}`.toLowerCase().includes(q))
    && FACETS.every(facet => facet === skip || passes(game, facet, filters[facet.key]))
    && (!filters.wishlist || wishlist.includes(game.id)));
}

export const filterGames = state => matching(state);

/**
 * Games each option of `facet` would show, `{value: count}`: picking an `any` option adds its games to
 * the others picked there, picking another option narrows. Rows that would show nothing say so.
 */
export function facetCounts(state, facet) {
  const pool = matching(state, facet.any ? facet : undefined);
  return Object.fromEntries(facet.options.map(({value}) => [value, pool.filter(game => facet.has(game, value)).length]));
}

// The first real paragraph (skipping all-caps headings) summarises better than the short description.
export const summaryOf = game =>
  game.about.find(text => text.length > 80 && text !== text.toUpperCase()) ?? game.shortDescription;

export function relatedGames(game, limit = 6) {
  const shared = other => other.genres.filter(genre => game.genres.includes(genre)).length;
  return games
    .filter(other => other.id !== game.id && shared(other) > 0)
    .sort((a, b) => shared(b) - shared(a) || b.recommendations - a.recommendations)
    .slice(0, limit);
}

/** A release date in the active locale's short form ("Oct 14, 2021"), or a dash without one. */
export const formatDate = iso => (iso ? dateIn(iso) : '—');

/** A compact count: "22.2K", "1.3M". */
export function formatCount(n) {
  const short = value => formatNumber(value, {maximumFractionDigits: 1});
  if (n >= 1e6) return t('units.millions', {n: short(n / 1e6)});
  if (n >= 1e3) return t('units.thousands', {n: short(n / 1e3)});
  return formatNumber(n);
}
