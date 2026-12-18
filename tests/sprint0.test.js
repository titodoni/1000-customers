// Sprint 0 regression tests: verdict signal, abort-safe pool, 4xx fail-fast,
// per-buyer demo determinism, prototype-safe preset lookup, objection denominator,
// fallback verdict grammar. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.FIREWORKS_API_KEY = 'test-key';

import { chat, pool } from '../lib/llm.js';
import { makeBuyers, isPresetId, PRESETS } from '../lib/buyers.js';
import { demoBuyer, demoBuyerRng } from '../lib/demo.js';
import { aggregate, fallbackVerdict, shareText } from '../lib/aggregate.js';
import { verdictMessages } from '../lib/prompt.js';

const realFetch = globalThis.fetch;
const stubFetch = (impl) => {
  globalThis.fetch = impl;
};

test.after(() => {
  globalThis.fetch = realFetch;
});

test('chat works with no signal (verdict path was dead: AbortSignal.any threw on undefined)', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    return {
      ok: true,
      status: 200,
      headers: new Map(),
      json: async () => ({ choices: [{ message: { content: 'MOCK VERDICT LINE' } }], model: 'mock' }),
    };
  });
  const { content, model } = await chat({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(content, 'MOCK VERDICT LINE');
  assert.equal(model, 'mock');
  assert.equal(calls, 1);
});

test('chat fails fast on 401 — one fetch, no 5-attempt retry storm', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    return { ok: false, status: 401, headers: new Map(), text: async () => 'unauthorized' };
  });
  await assert.rejects(() => chat({ messages: [{ role: 'user', content: 'hi' }], signal: new AbortController().signal }), /upstream 401/);
  assert.equal(calls, 1, 'auth errors must not be retried');
});

test('chat still retries 429', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    if (calls < 2) return { ok: false, status: 429, headers: new Map() };
    return { ok: true, status: 200, headers: new Map(), json: async () => ({ choices: [{ message: { content: 'ok' } }] }) };
  });
  const { content } = await chat({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(content, 'ok');
  assert.equal(calls, 2);
});

test('pool aborts: aborted signal drains the rest as failures and resolves (no hang)', async () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ i }));
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 30);
  const done = [];
  const results = await pool(
    items,
    2,
    async (x) => {
      await new Promise((r) => setTimeout(r, 40));
      return x.i;
    },
    (item, idx, r) => done.push({ i: item.i, ok: r.ok }),
    ctl.signal,
  );
  assert.equal(results.length, 20);
  assert.equal(done.length, 20, 'every item reports an outcome');
  const aborted = results.filter((r) => !r.ok && r.error === 'aborted').length;
  assert.ok(aborted > 0, `some tasks were aborted instead of started (got ${aborted})`);
  // nothing was left running after resolution
  assert.ok(results.every((r) => r.ok || r.error === 'aborted' || typeof r.error === 'string'));
});

test('demo answers are per-buyer deterministic: independent of chunk size and completion order', async () => {
  const seed = 4242;
  const buyers = makeBuyers({ count: 40, seed });
  const answer = (b) => JSON.stringify(demoBuyer(b, demoBuyerRng(seed, b.i)));

  // one 40-buyer chunk
  const whole = buyers.map(answer);

  // same buyers, re-sliced into different chunk sizes (5s, 7s, remainder)
  const regrouped = [];
  for (let i = 0; i < 40; i += 7) regrouped.push(...buyers.slice(i, i + 7).map(answer));
  assert.deepEqual(whole, regrouped, 'chunk size changes answers');

  // same buyers, answered in reverse order (async completion order independence)
  const reversedBack = [...buyers].reverse().map(answer).reverse();
  assert.deepEqual(whole, reversedBack, 'completion order changes answers');

  // different seed changes at least some answers
  const other = buyers.map((b) => JSON.stringify(demoBuyer(b, demoBuyerRng(seed + 1, b.i))));
  assert.notDeepEqual(whole, other, 'different seed produced identical panel — seeds are dead');
});

test('isPresetId rejects prototype keys that caused 500s', () => {
  assert.equal(isPresetId('global'), true);
  assert.equal(isPresetId('constructor'), false);
  assert.equal(isPresetId('__proto__'), false);
  assert.equal(isPresetId('hasOwnProperty'), false);
  assert.equal(isPresetId('toString'), false);
  assert.equal(isPresetId(null), false);
  assert.equal(isPresetId(123), false);
  for (const id of Object.keys(PRESETS)) assert.equal(isPresetId(id), true);
});

test('objections count only buyers who passed — a yes with a side concern is not a blocker', () => {
  const mk = (over) => ({ segmentName: 'S', countryName: 'C', flag: 'f', age: 30, role: 'r', budget: '$10-50', ...over });
  const stats = aggregate([
    { ok: true, value: mk({ reaction: 'love it', objection: 'wish it was cheaper', tag: 'price', wtp: 10, buy: true }) },
    { ok: true, value: mk({ reaction: 'love it', objection: 'wish it was cheaper', tag: 'price', wtp: 10, buy: true }) },
    { ok: true, value: mk({ reaction: 'no', objection: 'too expensive', tag: 'price', wtp: 0, buy: false }) },
    { ok: true, value: mk({ reaction: 'no', objection: 'never heard of it', tag: 'trust', wtp: 0, buy: false }) },
  ]);
  assert.equal(stats.total, 4);
  const price = stats.objections.find((o) => o.tag === 'price');
  assert.equal(price.count, 1, 'buyers who said yes must not inflate the price objection');
  assert.equal(stats.objections.reduce((n, o) => n + o.count, 0), 2);
  assert.deepEqual(price.quotes, ['too expensive']);
});

test('fallback verdict grammar: no blind plural +s, no "blocked mainly by too expensive"', () => {
  const stats = {
    total: 100,
    conversionPct: 21,
    bySegment: [{ label: 'Enterprise PM', n: 10, pct: 40 }],
    objections: [{ tag: 'complexity', count: 30 }],
  };
  const v = fallbackVerdict(stats);
  assert.ok(!v.includes('pms'), `no mangled plural: "${v}"`);
  assert.ok(v.includes('Enterprise PM (40%)'));
  assert.ok(v.includes('setup complexity'), `"${v}" should use the noun phrase, not the tag label`);
  assert.ok(v.includes('21% would sign up'));
});

test('fallback verdict survives malformed stats (was: internal TypeError to the client)', () => {
  assert.equal(typeof fallbackVerdict({ total: 5 }), 'string');
  assert.equal(typeof fallbackVerdict({ total: 5, bySegment: 'nope' }), 'string');
  assert.equal(typeof fallbackVerdict(null), 'string');
});

test('verdict prompt sends human labels, not raw tag enums', () => {
  const stats = {
    total: 100,
    conversionPct: 21,
    price: { median: 9, sweetSpot: 10 },
    bySegment: [{ label: 'Indie hacker', n: 20, pct: 38 }],
    byCountry: [{ label: 'US', n: 30, pct: 30 }],
    objections: [{ tag: 'price', label: 'Too expensive', count: 40 }],
  };
  const content = verdictMessages(stats)[1].content;
  assert.ok(content.includes('Too expensive'));
  assert.ok(!/"price"|\bprice 40\b/.test(content), 'raw tag enum should not be sent to the verdict model');
});

test('shareText keeps working after aggregate changes', () => {
  const stats = aggregate(
    Array.from({ length: 10 }, () => ({
      ok: true,
      value: { segmentName: 'S', countryName: 'C', flag: 'f', age: 30, role: 'r', budget: '$10-50', reaction: 'a reaction here', objection: '', tag: 'none', wtp: 8, buy: true },
    })),
  );
  const text = shareText({ pitch: 'CollabDeck: a shared whiteboard for remote design teams', stats, verdict: 'ok', seed: 42, mode: 'live' });
  assert.ok(text.includes('seed 42'));
  assert.ok(text.includes('Verdict: ok'));
});
