// Aggregate buyer verdicts into the demand map.

const BUCKETS = [
  { label: '$0', test: (w) => w === 0 },
  { label: '1–10', test: (w) => w >= 1 && w <= 10 },
  { label: '11–25', test: (w) => w >= 11 && w <= 25 },
  { label: '26–50', test: (w) => w >= 26 && w <= 50 },
  { label: '51–100', test: (w) => w >= 51 && w <= 100 },
  { label: '101–200', test: (w) => w >= 101 && w <= 200 },
  { label: '200+', test: (w) => w > 200 },
];

const pct = (a, b) => (b === 0 ? 0 : Math.round((a / b) * 100));

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function round5(n) {
  return n <= 5 ? n : Math.max(5, Math.round(n / 5) * 5);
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
  const tagCounts = new Map();
  const tagQuotes = new Map();
  const wtps = [];

  for (const v of good) {
    const segName = v.segmentName || 'Unknown';
    const countryName = v.countryName || 'Unknown';
    if (!bySeg.has(segName)) bySeg.set(segName, { n: 0, buys: 0 });
    const s = bySeg.get(segName);
    s.n++;
    if (v.buy) s.buys++;

    if (!byCountry.has(countryName)) byCountry.set(countryName, { n: 0, buys: 0, flag: v.flag || '🌐' });
    const c = byCountry.get(countryName);
    c.n++;
    if (v.buy) c.buys++;

    if (v.tag && v.tag !== 'none') {
      tagCounts.set(v.tag, (tagCounts.get(v.tag) || 0) + 1);
      if (v.objection) {
        if (!tagQuotes.has(v.tag)) tagQuotes.set(v.tag, []);
        const q = tagQuotes.get(v.tag);
        if (q.length < 3) q.push(v.objection);
      }
    }
    if (typeof v.wtp === 'number') wtps.push(v.wtp);
  }

  const buys = good.reduce((n, v) => n + (v.buy ? 1 : 0), 0);
  const paying = wtps.filter((w) => w > 0);
  const med = median(paying);

  const bars = BUCKETS.map((b) => ({ label: b.label, count: wtps.filter(b.test).length }));

  return {
    total,
    failed,
    conversionPct: pct(buys, total),
    buys,
    payingPct: pct(paying.length, total),
    bySegment: [...bySeg.entries()]
      .map(([label, s]) => ({ label, n: s.n, pct: pct(s.buys, s.n) }))
      .sort((a, b) => b.pct - a.pct || b.n - a.n),
    byCountry: [...byCountry.entries()]
      .map(([label, c]) => ({ label, flag: c.flag, n: c.n, pct: pct(c.buys, c.n) }))
      .sort((a, b) => b.pct - a.pct || b.n - a.n),
    objections: [...tagCounts.entries()]
      .map(([tag, count]) => ({
        tag,
        count,
        share: pct(count, tagCounts.size ? [...tagCounts.values()].reduce((a, b) => a + b, 0) : 1),
        quotes: tagQuotes.get(tag) || [],
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 3),
    price: {
      median: med,
      sweetSpot: round5(med),
      payingShare: pct(paying.length, total),
      bars,
    },
  };
}

export function fallbackVerdict(stats) {
  if (!stats.total) return 'Not enough responses to judge demand.';
  const seg = stats.bySegment.find((s) => s.n >= 5) || stats.bySegment[0];
  const obj = stats.objections[0];
  const parts = [
    `${stats.conversionPct}% would buy`,
    seg ? `strongest with ${seg.label.toLowerCase()}s (${seg.pct}%)` : '',
    obj ? `blocked mainly by ${obj.tag}` : '',
  ];
  return parts.filter(Boolean).join(' — ') + '.';
}

export function shareText({ pitch, stats, verdict, seed, mode }) {
  const first = (pitch || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  const obj = stats.objections.map((o) => o.tag).join(', ') || 'none';
  return [
    `1000 Customers Before You Ship — demand read in under a minute`,
    `Pitch: ${first}${(pitch || '').length > 90 ? '…' : ''}`,
    `Verdict: ${verdict}`,
    `Conversion: ${stats.conversionPct}% would buy · Price sweet spot: $${stats.price.sweetSpot}/mo · Top objections: ${obj}`,
    `Run seed ${seed}${mode === 'demo' ? ' (offline demo mode)' : ''} · Powered by Nexus Auto on Fireworks`,
  ].join('\n');
}
