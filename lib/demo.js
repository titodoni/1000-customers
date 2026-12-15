// Offline demo swarm: deterministic, plausible buyer reactions. Pure JS (Node + Worker).

import { SEGMENTS, rng } from './buyers.js';

const POS = [
  'This would save me hours every week.',
  'Honestly, I would try this today.',
  'Finally something built for my workflow.',
  'This is the missing piece for my stack.',
  'Straight to bookmarks, testing tonight.',
  'Useful. Simple pitch, clear value.',
];
const NEG = [
  'Looks like a nice-to-have, not a need.',
  'My current tools already do this.',
  'Interesting, but not for me right now.',
  'Feels early. Too rough to rely on.',
  'Skeptical until I see real proof.',
  'Nice idea, low priority for me.',
];
const OBJECTIONS = {
  price: ['too expensive for my budget', 'price is steep for what it does', 'hard to justify the cost'],
  trust: ['never heard of the maker', 'worried about data handling', 'no reviews or proof yet'],
  complexity: ['setup looks like a pain', 'too many steps to get value', 'unclear how it actually works'],
  need: ['I do not have this problem', 'my problem is different', 'not painful enough to switch'],
  alternative: ['my current tool already covers this', 'free alternatives exist', 'already built my own workaround'],
  timing: ['will check back when it matures', 'too early for me to adopt', 'maybe next quarter'],
};
const BANDS = { '$0-10': [1, 12], '$10-50': [8, 60], '$50-200': [25, 190], '$200+': [80, 400] };

function pick(arr, r) {
  return arr[Math.floor(r() * arr.length) % arr.length];
}

export function demoRng(seed) {
  return rng((seed ^ 0x9e3779b9) >>> 0);
}

export function demoBuyer(b, r) {
  const seg = SEGMENTS[b.segment] || SEGMENTS['indie-hacker'];
  const skeptic = b.skepticism === 'high' ? 0.55 : b.skepticism === 'medium' ? 0.8 : 1.1;
  const price = b.priceSensitivity === 'high' ? 0.8 : b.priceSensitivity === 'medium' ? 1 : 1.15;
  const buy = r() < seg.buyBase * skeptic * price;
  const tag = buy && r() < 0.45 ? 'none' : pick(seg.objections, r);
  const band = BANDS[b.budget] || [5, 50];
  const wtp = buy
    ? Math.round(band[0] + r() * (band[1] - band[0]) * price)
    : r() < 0.3
      ? Math.round(1 + r() * 10)
      : 0;
  return {
    ...b,
    reaction: buy ? pick(POS, r) : pick(NEG, r),
    objection: tag === 'none' ? '' : pick(OBJECTIONS[tag] || ['not for me'], r),
    tag,
    wtp: Math.min(500, wtp),
    buy,
    model: 'offline-sim',
  };
}
