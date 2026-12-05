// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {Http, Image} from '@ps5-react/core';
import {REMOTE_BASE, catalogUrl} from './catalog.js';

// The apps feed is a small JSON list on the catalog host (apps.json). Its download links are not
// release files: each is `/api/latest`, which redirects to the project's newest asset, so the
// catalog never needs editing for a new version.
let list = [];
let loaded = false;

export const apps = () => list;

// GitHub's own release API: `latest` is empty for a project whose releases are all prereleases
// (MihawkOS), so its newest listed release is the fallback.
async function latestRelease(repo) {
  if (!/^[A-Za-z0-9_.-]{1,40}\/[A-Za-z0-9_.-]{1,60}$/.test(repo || '')) return null;
  const latest = await Http.request(`https://api.github.com/repos/${repo}/releases/latest`, {maxBytes: 1024 * 1024});
  if (latest.ok) return latest.json();
  const listed = await Http.request(`https://api.github.com/repos/${repo}/releases?per_page=1`, {maxBytes: 1024 * 1024});
  if (!listed.ok) return null;
  const found = await listed.json();
  return Array.isArray(found) ? found[0] || null : null;
}

export async function loadApps() {
  if (loaded) return true;
  try {
    // The site's own copy is a CDN hit; the admin function costs a cold start. The list changes
    // only when a release is deployed, so the static copy comes first and the function is the
    // fallback for a host whose files are stale.
    let response = await Http.request(`${REMOTE_BASE}/apps.json`, {maxBytes: 512 * 1024}).catch(() => null);
    if (!response?.ok) response = await Http.request(`${REMOTE_BASE}/api/read?path=apps.json`, {maxBytes: 512 * 1024});
    if (!response.ok) { console.log(`apps: answered ${response.status}`); return false; }
    const data = JSON.parse(await response.text());
    if (!Array.isArray(data)) { console.log('apps: not a list'); return false; }
    list = data.filter(app => app && typeof app.id === 'string' && typeof app.title === 'string');
    list.forEach(app => { app.cover = catalogUrl(app.cover); });
    // Resolve each app's newest asset here, once per tab visit: the download then goes straight to
    // the asset URL instead of a redirect chain whose HTML hop made the engine ask for browser
    // verification. The static catalogue host runs no function, so GitHub itself is asked.
    await Promise.all(list.map(async app => {
      try {
        const release = await latestRelease(app.repo);
        const pattern = app.match ? new RegExp(app.match) : null;
        const asset = release && pattern && (release.assets || []).find(item => pattern.test(item.name));
        if (asset) {
          app.assetUrl = asset.browser_download_url;
          app.assetVersion = release.tag_name || '';
        }
      } catch (error) { console.log(`apps: ${app.id} asset not resolved: ${error.message}`); }
    }));
    // Built and warmed now, not when the tab opens: the cards render their first frame with the art
    // already on disk.
    list.forEach(app => appGame(app));
    try { Image.warm(list.map(app => app.cover).filter(Boolean)); } catch (error) {
      console.log(`apps: covers not warmed: ${error.message}`);
    }
    loaded = true;
    return true;
  } catch (error) {
    console.log(`apps: load failed: ${error && error.message ? error.message : error}`);
    return false;
  }
}

// An unresolved app has no link rather than a dead one: the static catalogue host cannot run the
// `/api/latest` function, and the download button then reads "No download source".
const FUNCTION_HOST = !/github\.io(\/|$)/i.test(REMOTE_BASE);
export const latestUrl = app => app.assetUrl || (FUNCTION_HOST
  ? `${REMOTE_BASE}/api/latest?repo=${encodeURIComponent(app.repo || '')}`
    + (app.match ? `&match=${encodeURIComponent(app.match)}` : '')
  : '');

// An app shown through the game UI: the same fields a catalog card and page read, so the screens
// need no app-specific code. Its one "release" is the latest-asset redirect.
const built = new Map();
export function appGame(app) {
  if (!built.has(app.id)) {
    built.set(app.id, {
      id: app.id,
      title: app.title,
      platform: 'ps5',
      platforms: ['ps5'],
      app: true,
      genres: [app.category || 'Apps'],
      providers: ['Apps'],
      developer: app.developer || '',
      publisher: app.developer || '',
      recommendations: 0,
      sizeGb: 0,
      metacritic: null,
      releaseDate: '',
      features: [],
      titleId: app.id,
      art: {cover: app.cover, hero: app.cover, tint: '#3a3a44', coverFallbacks: []},
      about: [app.summary].filter(Boolean),
      shots: [],
      releases: [{
        id: `${app.id}-latest`, format: 'binary', filename: `${app.id}.binary`,
        url: latestUrl(app), browserUrl: '', requiresBrowser: false,
        sizeBytes: null, provider: 'Apps', source: 'Apps', label: 'Latest release', version: app.assetVersion || '',
      }],
    });
  }
  return built.get(app.id);
}
