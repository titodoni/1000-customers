// Neutral general-consumer fallback panel (replaces tech presets as the user-visible fallback).
import test from 'node:test';
import assert from 'node:assert/strict';

import { GENERAL_PANEL, makeBuyers } from '../lib/buyers.js';

test('GENERAL_PANEL: neutral consumers, no tech roles, USD budgets, country mix sums ~100', () => {
  assert.equal(GENERAL_PANEL.segments.length, 6);
  assert.ok(!GENERAL_PANEL.segments.some((s) => /hacker|founder|developer|saas|ecom|enterprise/i.test(s.name)));
  const sum = Object.values(GENERAL_PANEL.countries).reduce((a, b) => a + b, 0);
  assert.equal(sum, 100);
  for (const s of GENERAL_PANEL_SEGMENTS()) {
    assert.ok(s.budgets.every((b) => b.startsWith('$')), `${s.name} budgets are USD`);
    assert.ok(s.objections.every((o) => ['price', 'trust', 'complexity', 'need', 'alternative', 'timing'].includes(o)));
  }
});

function GENERAL_PANEL_SEGMENTS() {
  return GENERAL_PANEL.segments;
}

test('makeBuyers consumes GENERAL_PANEL: general consumer personas, deterministic', () => {
  const buyers = makeBuyers({ count: 200, seed: 11, panel: GENERAL_PANEL });
  const names = new Set(GENERAL_PANEL.segments.map((s) => s.name));
  assert.ok(buyers.every((b) => names.has(b.segmentName)));
  assert.ok(buyers.every((b) => b.budget.startsWith('$')));
  assert.deepEqual(buyers, makeBuyers({ count: 200, seed: 11, panel: GENERAL_PANEL }));
});
