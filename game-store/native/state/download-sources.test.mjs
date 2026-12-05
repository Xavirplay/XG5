// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import assert from 'node:assert/strict';
import test from 'node:test';
import {BrowserRequired, createSourceResolver, sourceKind, webURL} from './download-sources.js';
const reply = (url, html, headers = {'content-type': 'text/html'}) => ({url, status: 200, ok: true, headers, text: async () => html});

test('provider classification does not match lookalike domains or execute non-HTTP URLs', () => {
  assert.equal(sourceKind({url: 'https://mediafire.com/file/id/name'}), 'mediafire');
  assert.equal(sourceKind({url: 'https://download1.mediafire.com/file'}), 'direct');
  assert.equal(sourceKind({url: 'https://vikingfile.com/d/id/file'}), 'direct');
  assert.equal(sourceKind({url: 'https://vikingfile.com.evil.test/f/id'}), 'direct');
  assert.equal(sourceKind({url: 'https://host.example/f/id', source: 'pegasus-0'}), 'browser');
  // AkiraBox left the catalog: a download saved from an earlier version opens in the browser.
  assert.equal(sourceKind({url: 'https://akirabox.to/id/file', requiresBrowser: true, source: 'pegasus-0'}), 'browser');
  for (const url of ['file:///etc/passwd', 'https://user:secret@example.com/a', 'https://example.com/\nfoo', 'https://example.com/\\foo'])
    assert.throws(() => webURL(url));
});

test('MediaFire and Viking parse only their designated download anchor, preserving URL case/query', async () => {
  for (const [url, id] of [['https://mediafire.com/file/x', 'downloadButton'], ['https://vikingfile.com/f/x', 'download-link']]) {
    const calls = [];
    const resolver = createSourceResolver({http: {request: async (url, options) => {
      calls.push({url, options});
      return options.method === 'HEAD' ? reply(url, '', {'content-type': 'application/octet-stream'}) :
        reply(url, `<a data-id="${id}" href="https://ads.example/bad">Download</a><a href="https://files.example/Case?key=A&amp;id=B" id="${id}">Download</a>`);
    }}});
    assert.equal((await resolver.resolve({url})).url, 'https://files.example/Case?key=A&id=B');
    assert.equal(calls[1].options.method, 'HEAD');
  }
});

test('Buzzheavier reads HX-Redirect and never forwards HX headers to the download host', async () => {
  const calls = [];
  const resolver = createSourceResolver({http: {request: async (url, options) => {
    calls.push({url, options});
    if (url.endsWith('/download')) return reply(url, '', {'hx-redirect': 'https://files.example/file'});
    if (options.method === 'HEAD') return reply(url, '', {});
    return reply(url, '<a hx-get="/abc/download">Download</a>');
  }}});
  assert.equal((await resolver.resolve({url: 'https://buzzheavier.com/abc'})).url, 'https://files.example/file');
  assert.equal(calls[1].options.followRedirects, false);
  assert.equal(calls[1].options.headers['HX-Request'], 'true');
  assert.equal(calls[2].options.headers, undefined);
});

test('a set volume reads its size from the file so a short download cannot pass as complete', async () => {
  const calls = [];
  const resolver = createSourceResolver({http: {request: async (url, options) => {
    calls.push({url, options});
    return {url, status: 200, ok: true, headers: {'content-type': 'application/octet-stream', 'content-length': '4294967296'},
      text: async () => ''};
  }}});
  const resolved = await resolver.resolve({url: 'https://dl4.example/Game.part01.rar'}, {size: true});
  assert.equal(resolved.expectedBytes, 4294967296);
  assert.equal(calls[0].options.method, 'HEAD');
  // A host that refuses the probe still downloads as before, without a size to check.
  const mute = createSourceResolver({http: {request: async () => { throw new Error('Provider HTTP 405.'); }}});
  const fallback = await mute.resolve({url: 'https://dl4.example/Game.part02.rar'}, {size: true});
  assert.equal(fallback.expectedBytes, undefined);
  assert.equal(fallback.url, 'https://dl4.example/Game.part02.rar');
});

test('a request refused by a momentarily full engine queue is asked again, not failed', async () => {
  let calls = 0;
  const waits = [];
  const resolver = createSourceResolver({wait: async ms => { waits.push(ms); }, http: {request: async url => {
    calls++;
    if (calls < 3) throw new Error('network.request : download/request queue is full (8 tasks); poll completed tasks');
    return reply(url, '', {'content-type': 'application/octet-stream', 'content-length': '1024'});
  }}});
  const resolved = await resolver.resolve({url: 'https://dl.example/part01.rar'}, {size: true});
  assert.equal(resolved.expectedBytes, 1024);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [250, 500]);
});

test('a host that answers HEAD without a length is measured by a one-byte range', async () => {
  const calls = [];
  const resolver = createSourceResolver({http: {request: async (url, options) => {
    calls.push(options);
    if (options.method === 'HEAD') return reply(url, '', {'content-type': 'application/octet-stream'});
    return {url, status: 206, ok: true, headers: {'content-type': 'application/octet-stream', 'content-range': 'bytes 0-0/2799388951'},
      text: async () => ''};
  }}});
  assert.equal((await resolver.resolve({url: 'https://dl.example/part09.rar'}, {size: true})).expectedBytes, 2799388951);
  assert.deepEqual(calls[1].headers, {Range: 'bytes=0-0'});
});

test('a range probe that redirects is never read as the file size', async () => {
  const resolver = createSourceResolver({http: {request: async (url, options) =>
    options.method === 'HEAD' ? reply(url, '', {}) : {url, status: 302, ok: false, headers: {'content-length': '138'}}}});
  assert.equal((await resolver.resolve({url: 'https://dl.example/part02.rar'}, {size: true})).expectedBytes, undefined);
});

test('challenge pages and HTML final URLs require browser verification; dead links stay unavailable', async () => {
  const resolver = createSourceResolver({http: {request: async url => reply(url, '<html>Verify</html>')}});
  await assert.rejects(resolver.resolve({url: 'https://mediafire.com/file/x'}), BrowserRequired);
  await assert.rejects(resolver.resolve({url: 'https://example.com'}, {directURL: 'https://example.com/page'}), BrowserRequired);
  const dead = createSourceResolver({http: {request: async () => ({status: 410, ok: false})}});
  await assert.rejects(dead.resolve({url: 'https://mediafire.com/file/x'}), /unavailable: HTTP 410/);
});

