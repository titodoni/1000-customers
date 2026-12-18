// Custom-audience stated budgets: own currency string (no "Says $" prefix),
// sorted low → high; preset budgets stay USD and in fixed order. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { aggregate } from '../lib/aggregate.js';

const buyer = (budget, over = {}) => ({
  ok: true,
  value: {
    segmentName: 'Ibu Rumah Tangga',
    countryName: 'Indonesia',
    flag: '🇮🇩',
    age: 34,
    role: 'mother',
    budget,
    reaction: 'a realistic reaction here',
    objection: 'price per wash',
    tag: 'price',
    wtp: 6,
    buy: false,
    ...over,
  },
});

test('custom IDR budget rows: raw labels, sorted low → high (jumbled input)', () => {
  const stats = aggregate([
    buyer('Rp 1.200.000–3.000.000'),
    buyer('Rp 100.000–300.000'),
    buyer('Rp 4.000.000–10.000.000'),
    buyer('Rp 300.000–800.000'),
    buyer('Rp 800.000–1.800.000', { buy: true }),
  ]);
  const labels = stats.byBudget.map((r) => r.label);
  assert.deepEqual(labels, [
    'Rp 100.000–300.000',
    'Rp 300.000–800.000',
    'Rp 800.000–1.800.000',
    'Rp 1.200.000–3.000.000',
    'Rp 4.000.000–10.000.000',
  ]);
  assert.ok(!labels.some((l) => l.startsWith('Says ')), 'no "Says $" prefix on local-currency budgets');
  const row = stats.byBudget.find((r) => r.label === 'Rp 800.000–1.800.000');
  assert.equal(row.n, 1);
  assert.equal(row.buys, 1);
  assert.equal(row.pct, 100);
});

test('preset USD budgets keep their original labels and fixed order', () => {
  const stats = aggregate([
    buyer('$200+'),
    buyer('$0-10'),
    buyer('$10-50'),
  ]);
  assert.deepEqual(
    stats.byBudget.map((r) => r.label),
    ['Says $0–10', 'Says $10–50', 'Says $200+'],
  );
});
