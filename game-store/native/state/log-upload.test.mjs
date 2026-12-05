// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// The console's QuickJS has no btoa (the runtime never calls JS_AddIntrinsicAToB), so sendLogs must
// encode the body itself. Run with btoa deleted to hold that: one file per POST, base64 body.
import assert from 'node:assert/strict';
import test from 'node:test';
import {FileSystem, Http} from '@ps5-react/core';

delete globalThis.btoa;
delete globalThis.atob;

import {LOG_DIR, QUEUE_DIR} from './paths.js';
const files = new Map([
  [`${LOG_DIR}/app.log`, 'line one\nsalam دنیا ✓\n'],
  [`${LOG_DIR}/app.prev.log`, 'older boot\n'],
]);

FileSystem.exists = path => files.has(path);
FileSystem.readFile = path => files.get(path);

const posted = [];
Http.request = async (url, options) => {
  posted.push({url, body: options.body});
  return {ok: true, status: 204};
};

import {sendLogs} from './log-upload.js';

test('each log posts alone as base64 the server can decode', async () => {
  posted.length = 0;
  assert.equal(await sendLogs(), 2);
  assert.equal(posted.length, 2);
  for (const {url, body} of posted) {
    assert.match(url, /\/api\/logs\?t=[^&]+&name=(app|app\.prev)\.log$/);
    const name = decodeURIComponent(url.split('name=')[1]);
    assert.equal(Buffer.from(body, 'base64').toString('utf8'), files.get(`${LOG_DIR}/${name}`));
  }
});

test('a log longer than the tail cap is cut, and still decodes', async () => {
  posted.length = 0;
  const big = 'x'.repeat(160 * 1024 + 500);
  files.set(`${LOG_DIR}/app.log`, big);
  await sendLogs();
  const body = posted.find(p => p.url.includes('name=app.log')).body;
  assert.equal(Buffer.from(body, 'base64').toString('utf8'), big.slice(-160 * 1024));
});

test('a non-2xx answer fails the send', async () => {
  Http.request = async () => ({ok: false, status: 400});
  await assert.rejects(sendLogs, /answered 400/);
});
