// Sprint 1 regression tests: audience-aware persona text, ISO country fallback,
// honest share text (disclosure, USD labels, model mix). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeBuyers, personaText, countryInfo } from '../lib/buyers.js';
import { validatePanel } from '../lib/panel.js';
import { aggregate, shareText } from '../lib/aggregate.js';

const panel = () =>
  validatePanel(
    {
      segments: [
        'Working mother with toddlers',
        'Stay-at-home mother with school-age children',
        'First-time young mother',
        'Arisan organizer',
        'Budget-minded grandmother',
        'Small warung owner reselling',
      ].map((name) => ({
        name,
        roles: ['role a', 'role b', 'role c'],
        budgets: ['Rp 25.000-50.000', 'Rp 50.000-100.000', 'Rp 100.000-200.000'],
        buyBase: 0.3,
        objections: ['price per wash', 'safety for baby clothes', 'not stocked at the nearest warung'],
      })),
      countries: { ID: 90, KE: 10 },
    },
    'housewives in Indonesia',
  );

test('personaText carries the generated panel objections into the live buyer prompt', () => {
  const buyers = makeBuyers({ count: 50, seed: 3, panel: panel() });
  const custom = buyers.find((b) => b.def);
  assert.ok(custom, 'custom buyer has a def');
  const text = personaText(custom);
  assert.ok(text.includes('Typical concerns:'), `persona should carry audience objections: ${text}`);
  assert.ok(text.includes('price per wash'));
  assert.ok(text.includes('safety for baby clothes'));
  // preset buyers are unchanged — no concerns block
  const preset = makeBuyers({ count: 10, seed: 3 })[0];
  assert.ok(!personaText(preset).includes('Typical concerns:'));
});

test('countries outside the built-in 21 resolve to real names (Kenya), not raw codes', () => {
  const info = countryInfo('KE');
  assert.equal(info.name, 'Kenya');
  assert.equal(info.flag, '🌐');
  assert.equal(countryInfo('ID').name, 'Indonesia');
  const buyers = makeBuyers({ count: 200, seed: 9, panel: panel() });
  const kenyan = buyers.find((b) => b.country === 'KE');
  assert.ok(kenyan, 'KE buyers exist in the panel');
  assert.equal(kenyan.countryName, 'Kenya');
});

test('shareText discloses simulated panel in BOTH modes and labels USD explicitly', () => {
  const stats = aggregate(
    Array.from({ length: 10 }, (_, i) => ({
      ok: true,
      value: {
        segmentName: 'Working mother with toddlers',
        countryName: 'Indonesia',
        flag: '🇮🇩',
        age: 30,
        role: 'role a',
        budget: 'Rp 50.000-100.000',
        reaction: 'Murah, tapi aman buat bayi?',
        objection: 'price per wash',
        tag: 'price',
        wtp: 4,
        buy: i < 3,
      },
    })),
  );
  for (const mode of ['live', 'demo']) {
    const text = shareText({ pitch: 'BersihWangi deterjen bubuk konsentrat aman untuk baju bayi', stats, verdict: 'ok', seed: 42, mode });
    assert.ok(text.includes('Simulated panel, not real customers'), `${mode}: missing disclosure`);
    assert.ok(text.includes('would sign up'), `${mode}: old "would buy" label`);
    assert.ok(text.includes('USD/mo'), `${mode}: missing USD label`);
    assert.ok(!text.includes('under a minute'), `${mode}: old timing claim`);
    assert.ok(text.includes('in about a minute'));
  }
  const live = shareText({
    pitch: 'BersihWangi deterjen bubuk konsentrat aman untuk baju bayi',
    stats,
    verdict: 'ok',
    seed: 42,
    mode: 'live',
    modelMix: [
      ['deepseek-v4p1-flash', 712],
      ['kimi-k2.7', 288],
    ],
  });
  assert.ok(live.includes('Models via Nexus Auto: deepseek-v4p1-flash ×712 · kimi-k2.7 ×288'));
  const noMix = shareText({ pitch: 'pitch long enough to be realistic', stats, verdict: 'ok', seed: 42, mode: 'demo' });
  assert.ok(!noMix.includes('Models via Nexus Auto'));
});
