// Audience-aware buyer panel tests. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeBuyers, personaText, SEGMENTS } from '../lib/buyers.js';
import { demoBuyer, demoRng } from '../lib/demo.js';
import { TAGS } from '../lib/prompt.js';
import { normalizeAudience, panelFor, panelGenerator, validatePanel, clearPanelCache } from '../lib/panel.js';

// Canned "housewives in Indonesia" panel, shaped exactly like the LLM is asked to return it.
const HOUSEWIVES_JSON = `{"segments":[
  {"name":"Working mother with toddlers","roles":["office worker with two toddlers","factory shift worker mom","WFH accountant raising kids"],"budgets":["Rp 30.000-75.000","Rp 75.000-150.000","Rp 150.000-250.000"],"buyBase":0.3,"objections":["price per wash","safety for baby clothes","no time to compare brands"]},
  {"name":"Stay-at-home mother with school-age children","roles":["full-time homemaker","PTA committee mother","homeschooling mother"],"budgets":["Rp 25.000-50.000","Rp 50.000-100.000","Rp 100.000-150.000"],"buyBase":0.34,"objections":["price per wash","not stocked at the nearest warung","already loyal to one brand"]},
  {"name":"First-time young mother","roles":["new mother on maternity leave","young mother living with in-laws","first-time mother on a tight budget"],"budgets":["Rp 20.000-50.000","Rp 50.000-75.000","Rp 75.000-125.000"],"buyBase":0.28,"objections":["safety for baby clothes","price per wash","worried about harsh chemicals"]},
  {"name":"Arisan organizer","roles":["monthly arisan host","community gathering organizer","neighborhood savings group leader"],"budgets":["Rp 50.000-100.000","Rp 100.000-200.000","Rp 200.000-300.000"],"buyBase":0.26,"objections":["needs to please the whole group","price per wash","brand must be known to members"]},
  {"name":"Budget-minded grandmother","roles":["grandmother buying for grandchildren","multigenerational household shopper","pensioner on a fixed income"],"budgets":["Rp 15.000-40.000","Rp 40.000-60.000","Rp 60.000-90.000"],"buyBase":0.2,"objections":["cheapest sachet is enough","price per wash","big pack costs too much upfront"]},
  {"name":"Laundry-outsource household","roles":["mother sending laundry to jasa laundry","apartment mom without a machine","mother with a helper doing the washing"],"budgets":["Rp 100.000-200.000","Rp 200.000-400.000","Rp 400.000-600.000"],"buyBase":0.24,"objections":["helper picks the brand","no say in what is used","price per wash"]},
  {"name":"Small warung owner reselling","roles":["warung owner stocking sachets","mini-market owner","stall vendor at the pasar"],"budgets":["Rp 300.000-750.000","Rp 750.000-1.500.000","Rp 1.500.000-3.000.000"],"buyBase":0.32,"objections":["margin per sachet too thin","distributor terms","brand must move fast on the shelf"]}
],"countries":{"ID":88,"MY":6,"SG":3,"US":3}}`;

const housewivesPanel = () => validatePanel(JSON.parse(HOUSEWIVES_JSON), 'housewives in Indonesia');

test('validatePanel accepts a real housewives panel with IDR budgets', () => {
  const panel = housewivesPanel();
  assert.ok(panel, 'panel should validate');
  assert.equal(panel.segments.length, 7);
  assert.ok(panel.segments.length >= 6 && panel.segments.length <= 8);
  // mother sub-segments, not tech segments
  assert.ok(panel.segments.some((s) => /mother/i.test(s.name)), 'has mother sub-segments');
  assert.ok(!panel.segments.some((s) => /hacker|founder|developer/i.test(s.name)), 'no tech segments');
  // budgets in IDR scale, not USD SaaS tiers
  for (const s of panel.segments) {
    assert.equal(s.budgets.length, 3);
    assert.ok(s.budgets.every((b) => b.includes('Rp')), `${s.name}: budgets use Rp, got ${s.budgets}`);
  }
  assert.ok(panel.segments.some((s) => s.objections.includes('price per wash')));
  // country mix is a valid ID-heavy mix
  assert.ok(panel.countries.ID >= 80);
  assert.equal(Object.keys(panel.countries).length, 4);
});

test('validatePanel rejects garbage and malformed panels', () => {
  assert.equal(validatePanel(null, 'x'), null);
  assert.equal(validatePanel('nope', 'x'), null);
  assert.equal(validatePanel({}, 'x'), null);
  assert.equal(validatePanel({ segments: [] }, 'x'), null);
  // too few valid segments
  const tooFew = { segments: HOUSEWIVES_JSON_SEGMENTS().slice(0, 5), countries: { ID: 100 } };
  assert.equal(validatePanel(tooFew, 'x'), null);
  // no valid countries (not ISO-2 codes)
  const badCountries = { segments: HOUSEWIVES_JSON_SEGMENTS(), countries: { Narnia: 100, '123': 50 } };
  assert.equal(validatePanel(badCountries, 'x'), null);
  // any real ISO-2 code is accepted, even outside the 21 built-in countries
  const kenya = validatePanel({ segments: HOUSEWIVES_JSON_SEGMENTS(), countries: { KE: 80, TZ: 20 } }, 'farmers in Kenya');
  assert.ok(kenya);
  assert.deepEqual(Object.keys(kenya.countries).sort(), ['KE', 'TZ']);
  assert.equal(kenya.countries.KE, 80);
  // segments missing required fields are dropped
  const holes = {
    segments: [
      ...HOUSEWIVES_JSON_SEGMENTS(),
      { name: 'no roles', budgets: ['Rp 1'], objections: [], buyBase: 0.5 },
    ],
    countries: { ID: 100 },
  };
  const okPanel = validatePanel(holes, 'x');
  assert.equal(okPanel.segments.length, 7);
});

function HOUSEWIVES_JSON_SEGMENTS() {
  return JSON.parse(HOUSEWIVES_JSON).segments;
}

test('makeBuyers consumes the generated panel: mother segments, IDR budgets, deterministic seed', () => {
  const panel = housewivesPanel();
  const a = makeBuyers({ count: 300, seed: 4242, panel });
  const b = makeBuyers({ count: 300, seed: 4242, panel });
  assert.deepEqual(a, b, 'same seed + same panel → identical buyers');

  const names = new Set(panel.segments.map((s) => s.name));
  for (const buyer of a) {
    assert.ok(names.has(buyer.segmentName), `segmentName "${buyer.segmentName}" comes from the panel`);
    assert.ok(buyer.budget.includes('Rp'), `budget "${buyer.budget}" is IDR`);
    assert.ok(!SEGMENTS[buyer.segment], 'no preset segment keys leak in');
    assert.ok(buyer.def && typeof buyer.def.buyBase === 'number');
  }
  const cc = new Set(a.map((x) => x.country));
  assert.ok([...cc].every((c) => c in panel.countries));
  // persona text carries the free-form segment name + local budget
  assert.ok(personaText(a[0]).includes(a[0].segmentName));
  assert.ok(personaText(a[0]).includes(a[0].budget));
});

test('empty audience keeps the preset panel unchanged', () => {
  const buyers = makeBuyers({ count: 100, seed: 7 });
  for (const b of buyers) {
    assert.ok(SEGMENTS[b.segment], `segment "${b.segment}" is a preset segment`);
    assert.equal(b.def, undefined);
  }
  assert.deepEqual(makeBuyers({ count: 100, seed: 7 }), buyers);
});

test('demoBuyer works on generated panel buyers and never leaks the def field', () => {
  const panel = housewivesPanel();
  const buyers = makeBuyers({ count: 200, seed: 99, panel });
  const r = demoRng(99);
  for (const b of buyers) {
    const out = demoBuyer(b, r);
    assert.equal(out.def, undefined, 'def must not reach the UI/CSV');
    assert.ok(TAGS.includes(out.tag) || out.tag === 'other', `tag "${out.tag}" is in the enum`);
    assert.equal(typeof out.buy, 'boolean');
    if (out.tag === 'other') assert.ok(out.objection.length > 0, 'free-text objection kept as the quote');
  }
  // free-text objections map onto the tag enum for aggregation
  assert.ok(
    buyers.some((b) => {
      const out = demoBuyer(b, demoRng(b.i + 1));
      return out.tag === 'price' || out.tag === 'trust' || out.tag === 'other';
    }),
  );
});

test('panelFor caches success by normalized audience; repeat runs do not pay again', async () => {
  clearPanelCache();
  let calls = 0;
  const gen = async () => {
    calls++;
    return housewivesPanel();
  };
  const first = await panelFor('Housewives  in INDONESIA', gen);
  assert.equal(first.fallback, false);
  assert.equal(first.panel.segments.length, 7);

  const second = await panelFor('housewives in indonesia', gen); // same normalized key
  assert.equal(second.cached, true);
  assert.equal(second.fallback, false);
  assert.equal(calls, 1, 'generate called exactly once');
});

test('panelFor falls back on failure, never throws, and does not cache the failure', async () => {
  clearPanelCache();
  let fail = true;
  const gen = async () => {
    if (fail) throw new Error('upstream 500');
    return housewivesPanel();
  };
  const out = await panelFor('garbage audience text !!', gen);
  assert.equal(out.fallback, true);
  assert.equal(out.panel, null);
  assert.match(out.note, /general consumer panel/);

  // failure not cached: a retry with a working generator succeeds
  fail = false;
  const retry = await panelFor('garbage audience text !!', gen);
  assert.equal(retry.fallback, false);
  assert.ok(retry.panel);
});

test('panelGenerator: garbage LLM output → fallback; parallel calls dedupe to one generation', async () => {
  clearPanelCache();
  // a chat that returns junk (no JSON anywhere)
  const junkChat = async () => ({ content: 'sorry, I cannot do that' });
  const gen = panelGenerator(junkChat);
  const out = await panelFor('asdfsdf not an audience', gen);
  assert.equal(out.fallback, true);
  assert.match(out.note, /general consumer panel/);

  // working chat: three concurrent resolutions share one in-flight call
  clearPanelCache();
  let calls = 0;
  const okChat = async () => {
    calls++;
    return { content: HOUSEWIVES_JSON };
  };
  const gen2 = panelGenerator(okChat);
  const [x, y, z] = await Promise.all([
    panelFor('housewives in indonesia', gen2),
    panelFor('housewives in indonesia', gen2),
    panelFor('housewives in indonesia', gen2),
  ]);
  assert.equal(calls, 1);
  assert.equal(x.fallback, false);
  assert.equal(y.fallback, false);
  assert.equal(z.fallback, false);
});

test('normalizeAudience collapses case and whitespace', () => {
  assert.equal(normalizeAudience('  Housewives   in INDONESIA '), 'housewives in indonesia');
  assert.equal(normalizeAudience(''), '');
});

test('detergent end-to-end (offline sim over the generated panel): mothers answer, not developers', () => {
  const panel = housewivesPanel();
  const buyers = makeBuyers({ count: 500, seed: 1234, panel });
  const r = demoRng(1234);
  const results = buyers.map((b) => ({ ok: true, value: demoBuyer(b, r) }));
  const segmentNames = new Set(results.map((x) => x.value.segmentName));
  assert.ok([...segmentNames].every((n) => panel.segments.some((s) => s.name === n)));
  assert.ok([...segmentNames].some((n) => /mother/i.test(n)));
  assert.ok(![...segmentNames].some((n) => /developer|hacker|founder/i.test(n)));
  // every stated budget is IDR
  assert.ok(results.every((x) => x.value.budget.includes('Rp')));
});
