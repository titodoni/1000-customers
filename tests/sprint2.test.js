// Sprint 2 regression tests: SSRF guard, HTML-only fetch, capped reads, panel cache bound.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { fetchPitch, htmlToText, isPrivateAddress, isIpLiteral } from '../lib/fetchpitch.js';
import { panelFor, clearPanelCache, validatePanel } from '../lib/panel.js';

const realFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = realFetch;
});

test('isPrivateAddress blocks loopback/private/link-local/metadata, allows public', () => {
  for (const ip of [
    '127.0.0.1',
    '127.255.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '224.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
  ]) {
    assert.equal(isPrivateAddress(ip), true, `${ip} should be blocked`);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']) {
    assert.equal(isPrivateAddress(ip), false, `${ip} should be allowed`);
  }
  assert.equal(isIpLiteral('example.com'), false);
  assert.equal(isIpLiteral('127.0.0.1'), true);
  assert.equal(isIpLiteral('[::1]'), true);
});

test('fetchPitch blocks localhost, private IPs and metadata hosts before any network call', async () => {
  globalThis.fetch = async () => {
    throw new Error('NETWORK CALLED — SSRF guard failed');
  };
  for (const url of [
    'http://localhost:8787/api/health',
    'http://127.0.0.1:8787/api/health',
    'http://10.0.0.1/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://metadata.google.internal/',
    'http://foo.local/',
    'file:///etc/passwd',
    'ftp://example.com/',
  ]) {
    await assert.rejects(() => fetchPitch(url), /not allowed|Only http/i, `${url} should be rejected`);
  }
});

test('fetchPitch DNS lookup hook rejects hostnames resolving to private IPs', async () => {
  globalThis.fetch = async () => {
    throw new Error('NETWORK CALLED — DNS guard failed');
  };
  await assert.rejects(
    () => fetchPitch('https://rebind.example/', 8000, { lookup: async () => ['127.0.0.1'] }),
    /not allowed/,
  );
  await assert.rejects(
    () => fetchPitch('https://mixed.example/', 8000, { lookup: async () => ['93.184.216.34', '10.1.2.3'] }),
    /not allowed/,
  );
});

test('fetchPitch rejects non-HTML content types and redirects to private addresses', async () => {
  globalThis.fetch = async () =>
    new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
  await assert.rejects(() => fetchPitch('https://example.com/api'), /not an HTML page/);

  globalThis.fetch = async () =>
    new Response('', { status: 302, headers: { location: 'http://127.0.0.1/secret' } });
  await assert.rejects(() => fetchPitch('https://example.com/'), /not allowed/);
});

test('fetchPitch reads HTML, caps bytes, strips control chars', async () => {
  const big = `<html><body><p>${'A real product pitch sentence for buyers. '.repeat(40)}</p><p>${'x'.repeat(900_000)}</p></body></html>`;
  globalThis.fetch = async () => new Response(big, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const text = await fetchPitch('https://example.com/');
  assert.ok(text.length > 60 && text.length <= 3500);
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text));
  assert.ok(htmlToText('a\u0000b\u0007c').includes('abc'));
});

test('panel cache is LRU-bounded (evicts oldest beyond cap)', async () => {
  clearPanelCache();
  const panel = validatePanel(
    {
      segments: Array.from({ length: 6 }, (_, i) => ({
        name: `Seg ${i}`,
        roles: ['a', 'b'],
        budgets: ['$1', '$2'],
        buyBase: 0.3,
        objections: ['price', 'trust'],
      })),
      countries: { US: 100 },
    },
    'x',
  );
  let calls = 0;
  const gen = async () => {
    calls++;
    return panel;
  };
  for (let i = 0; i < 505; i++) await panelFor(`audience ${i}`, gen);
  assert.equal(calls, 505);
  // newest is still cached
  const hit = await panelFor('audience 504', gen);
  assert.equal(hit.cached, true);
  assert.equal(calls, 505);
  // oldest was evicted → regenerated
  const miss = await panelFor('audience 0', gen);
  assert.equal(miss.cached, false);
  assert.equal(calls, 506);
});
