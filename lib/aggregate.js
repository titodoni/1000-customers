// Aggregate buyer verdicts into the demand map.
// Pure JS so Node, the Worker and the browser all run this same code.

const BUCKETS = [
  { label: '$0', test: (w) => w === 0 },
  { label: '$1–10', test: (w) => w >= 1 && w <= 10 },
  { label: '$11–25', test: (w) => w >= 11 && w <= 25 },
  { label: '$26–50', test: (w) => w >= 26 && w <= 50 },
  { label: '$51–100', test: (w) => w >= 51 && w <= 100 },
  { label: '$101–200', test: (w) => w >= 101 && w <= 200 },
  { label: '$200+', test: (w) => w > 200 },
];

const BUDGETS = ['$0-10', '$10-50', '$50-200', '$200+'];
const BUDGET_LABELS = { '$0-10': 'Says $0–10', '$10-50': 'Says $10–50', '$50-200': 'Says $50–200', '$200+': 'Says $200+' };
const AGES = [
  { label: '18–24', test: (a) => a >= 18 && a <= 24 },
  { label: '25–34', test: (a) => a >= 25 && a <= 34 },
  { label: '35–44', test: (a) => a >= 35 && a <= 44 },
  { label: '45–54', test: (a) => a >= 45 && a <= 54 },
  { label: '55+', test: (a) => a >= 55 },
];

// Plain-language names for the objection tags the model is allowed to return.
export const TAG_LABELS = {
  price: 'Too expensive',
  trust: 'Does not trust it yet',
  complexity: 'Looks hard to set up',
  need: 'Does not need it',
  alternative: 'Already has a workaround',
  timing: 'Wrong time',
  other: 'Something else',
  none: 'No objection',
};

const pct = (a, b) => (b === 0 ? 0 : Math.round((a / b) * 100));

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function percentile(sorted, q) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)));
  return sorted[i];
}

function round5(n) {
  return n <= 5 ? n : Math.max(5, Math.round(n / 5) * 5);
}

// First number in a budget string ("Rp 1.200.000–3.000.000" → 1200000) so custom
// audience budgets read low → high like the preset tiers.
function budgetLow(label) {
  const cleaned = String(label).replace(/([.,])(?=\d{3}(\D|$))/g, '');
  const m = cleaned.match(/\d+/);
  return m ? Number(m[0]) : Number.MAX_SAFE_INTEGER;
}

export function aggregate(results) {
  // results: array of {ok, value} in buyer order; value has persona + reaction fields
  const good = [];
  let failed = 0;
  for (const r of results) {
    if (r && r.ok && r.value) good.push(r.value);
    else failed++;
  }
  const total = good.length;
  const bySeg = new Map();
  const byCountry = new Map();
  const byBudget = new Map();
  const tagCounts = new Map();
  const tagQuotes = new Map();
  const wtps = [];

  const bump = (map, key, v, extra) => {
    if (!map.has(key)) map.set(key, { n: 0, buys: 0, wtps: [], ...extra });
    const row = map.get(key);
    row.n++;
    if (v.buy) row.buys++;
    if (typeof v.wtp === 'number' && v.wtp > 0) row.wtps.push(v.wtp);
    return row;
  };

  for (const v of good) {
    bump(bySeg, v.segmentName || 'Unknown segment', v);
    bump(byCountry, v.countryName || 'Unknown country', v, { flag: v.flag || '' });
    // preset budgets stay in their fixed order; audience-local budget strings
    // (e.g. "Rp 50.000-100.000") are appended as-is so the tab is never empty
    if (v.budget) bump(byBudget, String(v.budget), v);

    // objections are the reasons buyers who PASSED gave; buyers who signed up
    // and mentioned a side concern are not "blocked" and must not inflate these counts
    if (!v.buy && v.tag && v.tag !== 'none') {
      tagCounts.set(v.tag, (tagCounts.get(v.tag) || 0) + 1);
      if (v.objection) {
        if (!tagQuotes.has(v.tag)) tagQuotes.set(v.tag, []);
        const q = tagQuotes.get(v.tag);
        if (q.length < 3 && !q.includes(v.objection)) q.push(v.objection);
      }
    }
    if (typeof v.wtp === 'number') wtps.push(v.wtp);
  }

  const rows = (map, labeler) =>
    [...map.entries()]
      .map(([key, r]) => ({
        label: labeler(key),
        n: r.n,
        buys: r.buys,
        pct: pct(r.buys, r.n),
        medWtp: median(r.wtps),
        flag: r.flag || '',
      }))
      .sort((a, b) => b.pct - a.pct || b.n - a.n);

  const buys = good.reduce((n, v) => n + (v.buy ? 1 : 0), 0);
  const paying = wtps.filter((w) => w > 0).sort((a, b) => a - b);
  const med = median(paying);
  const tagTotal = [...tagCounts.values()].reduce((a, b) => a + b, 0) || 1;

  return {
    total,
    failed,
    requested: results.length,
    buys,
    conversionPct: pct(buys, total),
    payingPct: pct(paying.length, total),
    bySegment: rows(bySeg, (k) => k),
    byCountry: rows(byCountry, (k) => k),
    byBudget: [
      ...BUDGETS.filter((b) => byBudget.has(b)).map((b) => {
        const r = byBudget.get(b);
        return { label: BUDGET_LABELS[b], n: r.n, buys: r.buys, pct: pct(r.buys, r.n), medWtp: median(r.wtps) };
      }),
      ...[...byBudget.keys()]
        .filter((b) => !BUDGETS.includes(b))
        .map((b) => {
          const r = byBudget.get(b);
          // custom audience budgets keep their own currency string, no "Says $" prefix
          return { label: b, n: r.n, buys: r.buys, pct: pct(r.buys, r.n), medWtp: median(r.wtps) };
        })
        .sort((a, b) => budgetLow(a.label) - budgetLow(b.label) || b.n - a.n),
    ],
    byAge: AGES.map((a) => {
      const hits = good.filter((v) => a.test(Number(v.age)));
      const b = hits.filter((v) => v.buy).length;
      return { label: a.label, n: hits.length, buys: b, pct: pct(b, hits.length) };
    }).filter((r) => r.n > 0),
    objections: [...tagCounts.entries()]
      .map(([tag, count]) => ({
        tag,
        label: TAG_LABELS[tag] || tag,
        count,
        share: pct(count, tagTotal),
        quotes: tagQuotes.get(tag) || [],
      }))
      .sort((a, b) => b.count - a.count),
    price: {
      median: med,
      sweetSpot: round5(med),
      payingShare: pct(paying.length, total),
      p25: percentile(paying, 0.25),
      p75: percentile(paying, 0.75),
      p90: percentile(paying, 0.9),
      bars: BUCKETS.map((b) => {
        const count = wtps.filter(b.test).length;
        return { label: b.label, count, share: pct(count, total) };
      }),
    },
    quotes: sampleQuotes(good),
  };
}

// A handful of reactions in the buyers' own words, kept distinct so 10 rows never
// repeat the same sentence, half from buyers who would sign up and half from those who would not.
function sampleQuotes(good) {
  const pick = (wantBuy) => {
    const seen = new Set();
    const out = [];
    for (const v of good) {
      if (!!v.buy !== wantBuy) continue;
      const text = String(v.reaction || '').trim();
      if (text.length < 8 || seen.has(text.toLowerCase())) continue;
      seen.add(text.toLowerCase());
      out.push({
        reaction: text,
        objection: v.objection || '',
        segmentName: v.segmentName || '',
        countryName: v.countryName || '',
        flag: v.flag || '',
        age: v.age ?? null,
        role: v.role || '',
        wtp: typeof v.wtp === 'number' ? v.wtp : 0,
        tag: v.tag || 'none',
      });
      if (out.length >= 12) break;
    }
    return out;
  };
  return { buy: pick(true), pass: pick(false) };
}

// Noun phrases so the fallback verdict reads "blocked mainly by price", not "by too expensive".
const OBJ_NOUNS = {
  price: 'price',
  trust: 'trust',
  complexity: 'setup complexity',
  need: 'lack of need',
  alternative: 'existing workarounds',
  timing: 'timing',
  other: 'something else',
};

export function fallbackVerdict(stats) {
  if (!stats || !stats.total) return 'Not enough responses to judge demand.';
  const seg = Array.isArray(stats.bySegment) ? stats.bySegment.find((s) => s.n >= 5) || stats.bySegment[0] : null;
  const obj = Array.isArray(stats.objections) ? stats.objections[0] : null;
  const parts = [
    `${Number.isFinite(stats.conversionPct) ? stats.conversionPct : 0}% would sign up`,
    seg ? `strongest with ${seg.label} (${seg.pct}%)` : '',
    obj ? `blocked mainly by ${OBJ_NOUNS[obj.tag] || obj.tag}` : '',
  ].filter(Boolean);
  return parts.join(', ') + '.';
}

export function shareText({ pitch, stats, verdict, seed, mode, modelMix }) {
  const first = (pitch || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  const obj = stats.objections.slice(0, 3).map((o) => o.label || o.tag).join(', ') || 'none';
  const best = stats.bySegment.find((s) => s.n >= 5) || stats.bySegment[0];
  const mix =
    Array.isArray(modelMix) && modelMix.length
      ? `Models via Nexus Auto: ${modelMix
          .slice(0, 3)
          .map(([m, n]) => `${m} ×${n}`)
          .join(' · ')}${modelMix.length > 3 ? ` +${modelMix.length - 3} more` : ''}`
      : '';
  return [
    '1000 Customers Before You Ship — demand read in about a minute',
    `Pitch: ${first}${(pitch || '').length > 90 ? '…' : ''}`,
    `Verdict: ${verdict}`,
    `${stats.total} simulated buyers · ${stats.conversionPct}% would sign up or try · median would pay $${stats.price.median} USD/mo · price sweet spot $${stats.price.sweetSpot} USD/mo`,
    `Best segment: ${best ? `${best.label} (${best.pct}%)` : '—'} · Top objections: ${obj}`,
    mix,
    `Simulated panel, not real customers · Run seed ${seed}${mode === 'demo' ? ' (offline demo panel)' : ' (live simulated panel)'} · Powered by Nexus Auto on Fireworks`,
  ]
    .filter(Boolean)
    .join('\n');
}
