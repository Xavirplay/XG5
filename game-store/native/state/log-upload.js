// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {FileSystem, Http} from '@ps5-react/core';
import {ENDPOINT} from './presence.js';
import {LEGACY_DIR, LOG_DIR, QUEUE_DIR} from './paths.js';

// What an admin needs to see a problem: the engine's current and previous boot logs, and the queue's
// downloads.json. Each file posts alone — a longer one goes as its tail, sized so the body still
// posts inside a few minutes on the console's slow upstream. The queue's file has two homes across
// versions: both are offered, one is found.
const ENGINE = '/data/ps5-react/PPSA07070';
const FILES = [[`${LOG_DIR}/app.log`, 'app.log'], [`${LOG_DIR}/app.prev.log`, 'app.prev.log'],
  [`${QUEUE_DIR}/downloads.json`, 'downloads.json'],
  // A console that upgraded keeps its previous boot's log in the folder the move put it in.
  [`${LOG_DIR}/legacy/app.log`, 'legacy-app.log'], [`${LOG_DIR}/legacy/app.prev.log`, 'legacy-app.prev.log'],
  [`${ENGINE}/queue/downloads.json`, 'downloads.json'], [`/data/${LEGACY_DIR}/downloads.json`, 'downloads.json']];
const TAIL = 160 * 1024;

import {REPORT_TOKEN as TOKEN} from './presence.js';

// The console's client cannot set a content type, so the file rides as base64 in a raw body — the
// server decodes it without depending on one. The runtime enable only the intrinsics the React bundle
// needs and never calls JS_AddIntrinsicAToB, so there is no btoa: encode here instead.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const base64 = text => {
  const bytes = unescape(encodeURIComponent(text));
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const rest = bytes.length - i;
    const n = (bytes.charCodeAt(i) << 16) |
      ((rest > 1 ? bytes.charCodeAt(i + 1) : 0) << 8) |
      (rest > 2 ? bytes.charCodeAt(i + 2) : 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] +
      (rest > 1 ? B64[(n >> 6) & 63] : '=') + (rest > 2 ? B64[n & 63] : '=');
  }
  return out;
};

export async function sendLogs() {
  const files = [];
  for (const [path, name] of FILES) {
    if (!FileSystem.exists(path)) continue;
    let content = FileSystem.readFile(path);
    if (content.length > TAIL) content = content.slice(-TAIL);
    console.log(`[log-upload] ${name} is ${content.length} bytes from ${path}`);
    files.push([name, content]);
  }
  if (!files.length) throw new Error('no log files were found on this console');
  for (const [name, content] of files) {
    const response = await Http.request(`${ENDPOINT}/api/logs?t=${TOKEN}&name=${name}`,
      {method: 'POST', body: base64(content), maxBytes: 1024});
    if (!response.ok) throw new Error(`the log server answered ${response.status} for ${name}`);
  }
  return files.length;
}
