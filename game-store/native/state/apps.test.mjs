// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// The apps feed's download links are redirects to the newest release asset, never a fixed file, so
// adding an app to the catalog does not pin a version.
import assert from 'node:assert/strict';
import test from 'node:test';
import {Http} from '@ps5-react/core';
import {apps, latestUrl, loadApps} from './apps.js';

test('the apps feed loads and each app resolves to its newest asset', async () => {
  const feed = [
    {id: 'evo-player', title: 'EVO Player', repo: 'sainsaji/EVO-PLAYER-PS5', match: 'EVOPlayer-v[0-9.]+-PPSA99039\\.ffpfsc$'},
    {id: 'broken'},
    {id: 'mihawkos', title: 'MihawkOS', repo: 'mihawk-99/PS5_MihawkOS', match: ''},
  ];
  const calls = [];
  Http.request = async requested => {
    calls.push(requested);
    if (/\/apps\.json$/.test(requested)) return {ok: true, status: 200, text: async () => JSON.stringify(feed)};
    // One app's lookup fails, which leaves its redirect link in place.
    if (requested.includes('mihawk')) return {ok: false, status: 500};
    return {ok: true, status: 200, json: async () => ({
      tag_name: 'v1',
      assets: [{name: 'EVOPlayer-v1-PPSA99039.ffpfsc',
        browser_download_url: 'https://github.com/sainsaji/EVO-PLAYER-PS5/releases/download/v1/x.ffpfsc'}],
    })};
  };
  assert.equal(await loadApps(), true);
  // The site's own copy is a CDN hit; the admin function is only the fallback.
  assert.match(calls[0], /\/apps\.json$/);
  assert.deepEqual(apps().map(app => app.id), ['evo-player', 'mihawkos']);
  // A resolved asset skips the redirect chain; an app whose lookup failed has no dead link.
  assert.match(latestUrl(apps()[0]), /releases\/download\/v1\/x\.ffpfsc$/);
  assert.equal(latestUrl(apps()[1]), '');
});
