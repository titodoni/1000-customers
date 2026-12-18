// Auto panel from pitch (default when audience is empty): infer audience + design
// sub-segments; cached per pitch; seeded into audience cache for Compare variant.
import test from 'node:test';
import assert from 'node:assert/strict';

import { autoPanelMessages } from '../lib/prompt.js';
import { autoPanelFor, autoPanelGenerator, panelFor, clearPanelCache, clearAutoCache } from '../lib/panel.js';
import { makeBuyers } from '../lib/buyers.js';

const GUITAR_JSON = `{"audience":"hobbyist guitarists and music teachers in the US and UK","segments":[
  {"name":"Guitar teachers","roles":["private teacher","school music teacher","studio coach"],"budgets":["$5-10","$10-20","$20-40"],"buyBase":0.4,"objections":["mic detection unreliable","already use YouTube"]},
  {"name":"Gigging band members","roles":["weekend band guitarist","church player","cover band sideman"],"budgets":["$5-10","$10-20","$20-40"],"buyBase":0.35,"objections":["too basic","no time"]},
  {"name":"Bedroom guitarists","roles":["hobby player","self-taught learner","returning adult player"],"budgets":["$0-6","$6-10","$10-20"],"buyBase":0.3,"objections":["free apps exist","mic is flaky"]},
  {"name":"Parents of young players","roles":["parent buying lessons","parent of teen guitarist","family plan buyer"],"budgets":["$6-10","$10-20","$20-30"],"buyBase":0.28,"objections":["screen time","worth it?"]},
  {"name":"Student musicians","roles":["high school guitarist","college band member","music student"],"budgets":["$0-6","$6-10","$10-15"],"buyBase":0.25,"objections":["price","free alternatives"]},
  {"name":"Returning older players","roles":["parent picking it back up","empty-nester","casual strummer"],"budgets":["$6-10","$10-20","$20-40"],"buyBase":0.22,"objections":["too busy","not sure it helps"]}
],"countries":{"US":62,"GB":26,"CA":12}}`;

test('autoPanelMessages: pitch in, infer-audience rules out (no tech default)', () => {
  const content = autoPanelMessages('ChordLoop: 10-minute daily guitar practice app, $6/mo').map((m) => m.content).join('\n');
  assert.ok(content.includes('ChordLoop'));
  assert.match(content, /NOT indie hackers/i);
  assert.ok(content.includes('"audience"'));
});

test('autoPanelFor: guitar pitch → music panel, not indie hackers; cached per pitch', async () => {
  clearAutoCache();
  clearPanelCache();
  let calls = 0;
  const gen = autoPanelGenerator(async () => {
    calls++;
    return { content: GUITAR_JSON };
  });
  const out = await autoPanelFor('ChordLoop: 10-minute daily guitar practice app for hobbyists, $6/mo', gen);
  assert.equal(out.fallback, false);
  assert.equal(out.panel.segments.length, 6);
  assert.match(out.panel.audience, /guitar/i);
  assert.ok(out.panel.segments.some((s) => /Guitar teachers/i.test(s.name)));
  assert.ok(!out.panel.segments.some((s) => /hacker|founder/i.test(s.name)));

  const again = await autoPanelFor('  chordloop: 10-minute daily guitar practice app for hobbyists, $6/mo ', gen);
  assert.equal(again.cached, true);
  assert.equal(calls, 1);

  // buyers built from the auto panel are guitar people
  const buyers = makeBuyers({ count: 60, seed: 5, panel: out.panel });
  assert.ok(buyers.every((b) => out.panel.segments.some((s) => s.name === b.segmentName)));
});

test('autoPanelFor seeds the audience cache so Compare variant B gets the same panel', async () => {
  clearAutoCache();
  clearPanelCache();
  const gen = autoPanelGenerator(async () => ({ content: GUITAR_JSON }));
  const out = await autoPanelFor('ChordLoop guitar practice app $6/mo pitch long enough', gen);
  assert.equal(out.fallback, false);
  // variant B sends the inferred audience as `audience`; generator would fail — must hit cache
  const b = await panelFor(out.panel.audience, async () => {
    throw new Error('should not regenerate');
  });
  assert.equal(b.cached, true);
  assert.equal(b.fallback, false);
  assert.deepEqual(b.panel.segments.map((s) => s.name), out.panel.segments.map((s) => s.name));
});

test('autoPanelFor falls back cleanly on bad output / failure', async () => {
  clearAutoCache();
  const bad = autoPanelFor('some pitch that triggers garbage output from the model', async () => ({ content: 'not json' }));
  assert.equal((await bad).fallback, true);
  assert.equal((await bad).panel, null);
  assert.match((await bad).note, /general consumer panel/);
  const badAudience = autoPanelGenerator(async () => ({ content: JSON.stringify({ segments: JSON.parse(GUITAR_JSON).segments, countries: { US: 100 } }) }));
  await assert.rejects(() => badAudience({ pitch: 'x' }), /invalid auto panel/);
});
