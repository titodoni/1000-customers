// Deterministic synthetic buyer personas. Same seed -> same 1000 people.

export const COUNTRIES = {
  US: { name: 'United States', flag: '🇺🇸' },
  ID: { name: 'Indonesia', flag: '🇮🇩' },
  IN: { name: 'India', flag: '🇮🇳' },
  DE: { name: 'Germany', flag: '🇩🇪' },
  GB: { name: 'United Kingdom', flag: '🇬🇧' },
  BR: { name: 'Brazil', flag: '🇧🇷' },
  NG: { name: 'Nigeria', flag: '🇳🇬' },
  JP: { name: 'Japan', flag: '🇯🇵' },
  PH: { name: 'Philippines', flag: '🇵🇭' },
  CA: { name: 'Canada', flag: '🇨🇦' },
  AU: { name: 'Australia', flag: '🇦🇺' },
  FR: { name: 'France', flag: '🇫🇷' },
  MX: { name: 'Mexico', flag: '🇲🇽' },
  MY: { name: 'Malaysia', flag: '🇲🇾' },
  VN: { name: 'Vietnam', flag: '🇻🇳' },
  SG: { name: 'Singapore', flag: '🇸🇬' },
  AE: { name: 'UAE', flag: '🇦🇪' },
  ZA: { name: 'South Africa', flag: '🇿🇦' },
  TR: { name: 'Türkiye', flag: '🇹🇷' },
  PL: { name: 'Poland', flag: '🇵🇱' },
  ES: { name: 'Spain', flag: '🇪🇸' },
};

// roles / budgets / buyBase drive both the LLM persona and the offline demo.
export const SEGMENTS = {
  'indie-hacker': {
    name: 'Indie hacker',
    roles: ['solo founder', 'bootstrapped builder', 'micro-SaaS maker', 'side-project developer'],
    budgets: ['$0-10', '$10-50', '$10-50'],
    buyBase: 0.34,
    objections: ['price', 'need', 'alternative', 'timing'],
  },
  'saas-founder': {
    name: 'SaaS founder',
    roles: ['seed-stage founder', 'B2B SaaS CEO', 'startup co-founder', 'head of product'],
    budgets: ['$50-200', '$50-200', '$200+'],
    buyBase: 0.28,
    objections: ['price', 'trust', 'need', 'alternative'],
  },
  developer: {
    name: 'Developer',
    roles: ['backend engineer', 'full-stack developer', 'platform engineer', 'ML engineer'],
    budgets: ['$0-10', '$10-50', '$50-200'],
    buyBase: 0.3,
    objections: ['complexity', 'trust', 'price', 'alternative'],
  },
  designer: {
    name: 'Designer',
    roles: ['product designer', 'brand designer', 'design lead', 'freelance designer'],
    budgets: ['$0-10', '$10-50', '$50-200'],
    buyBase: 0.26,
    objections: ['price', 'complexity', 'alternative', 'need'],
  },
  marketer: {
    name: 'Marketer',
    roles: ['growth marketer', 'content lead', 'performance marketer', 'marketing manager'],
    budgets: ['$10-50', '$50-200', '$200+'],
    buyBase: 0.3,
    objections: ['trust', 'price', 'complexity', 'need'],
  },
  'smb-owner': {
    name: 'SMB owner',
    roles: ['shop owner', 'agency owner', 'clinic manager', 'restaurant owner'],
    budgets: ['$10-50', '$50-200', '$200+'],
    buyBase: 0.24,
    objections: ['price', 'complexity', 'trust', 'need'],
  },
  student: {
    name: 'Student',
    roles: ['CS undergrad', 'design student', 'MBA student', 'bootcamp learner'],
    budgets: ['$0-10', '$0-10', '$10-50'],
    buyBase: 0.18,
    objections: ['price', 'need', 'timing', 'complexity'],
  },
  freelancer: {
    name: 'Freelancer',
    roles: ['copywriter', 'web developer', 'video editor', 'consultant'],
    budgets: ['$0-10', '$10-50', '$50-200'],
    buyBase: 0.29,
    objections: ['price', 'timing', 'trust', 'alternative'],
  },
  'ecom-seller': {
    name: 'Ecom seller',
    roles: ['Shopify operator', 'DTC brand owner', 'marketplace seller', 'dropshipper'],
    budgets: ['$10-50', '$50-200', '$200+'],
    buyBase: 0.27,
    objections: ['price', 'trust', 'complexity', 'alternative'],
  },
  'enterprise-pm': {
    name: 'Enterprise PM',
    roles: ['enterprise product manager', 'ops program manager', 'IT procurement lead'],
    budgets: ['$200+', '$200+', '$50-200'],
    buyBase: 0.14,
    objections: ['trust', 'complexity', 'need', 'timing'],
  },
};

export const PRESETS = {
  global: {
    label: 'Global mix',
    blurb: '10 segments · 21 countries, weighted to the US, India and Indonesia',
    segments: { 'indie-hacker': 14, 'saas-founder': 10, developer: 14, designer: 8, marketer: 10, 'smb-owner': 10, student: 8, freelancer: 10, 'ecom-seller': 8, 'enterprise-pm': 8 },
    countries: { US: 22, IN: 12, ID: 10, DE: 8, GB: 8, BR: 7, NG: 5, PH: 5, CA: 5, AU: 4, FR: 4, JP: 4, MX: 3, VN: 3, SG: 3, AE: 2, ZA: 2, TR: 2, PL: 2, ES: 2 },
  },
  'us-eu': {
    label: 'US + Europe tech',
    blurb: '7 segments · 9 countries, half of them in the United States',
    segments: { 'indie-hacker': 18, 'saas-founder': 18, developer: 22, designer: 10, marketer: 12, freelancer: 8, 'enterprise-pm': 12 },
    countries: { US: 46, GB: 12, DE: 12, CA: 10, FR: 6, AU: 5, SG: 3, PL: 3, ES: 3 },
  },
  emerging: {
    label: 'Emerging markets',
    blurb: '7 segments · 9 countries across South and Southeast Asia, Latin America and Africa',
    segments: { 'indie-hacker': 16, developer: 18, 'smb-owner': 16, freelancer: 16, student: 14, marketer: 10, 'ecom-seller': 10 },
    countries: { ID: 20, IN: 20, BR: 14, NG: 12, PH: 10, VN: 8, MX: 6, ZA: 5, TR: 5 },
  },
  indonesia: {
    label: 'Indonesia local',
    blurb: '7 segments · 4 countries, 88% of the panel in Indonesia',
    segments: { 'indie-hacker': 16, 'smb-owner': 22, developer: 14, freelancer: 16, student: 14, marketer: 8, 'ecom-seller': 10 },
    countries: { ID: 88, SG: 6, MY: 3, US: 3 },
  },
  creators: {
    label: 'Creators + freelancers',
    blurb: '7 segments · 12 countries, freelancers and designers first',
    segments: { freelancer: 26, designer: 18, marketer: 18, 'indie-hacker': 12, student: 10, 'smb-owner': 8, 'ecom-seller': 8 },
    countries: { US: 26, ID: 12, IN: 12, GB: 8, BR: 8, PH: 6, NG: 6, CA: 6, DE: 5, AU: 5, MX: 3, VN: 3 },
  },
};

// Neutral fallback panel: used only when a custom/auto panel cannot be built
// (LLM error, invalid JSON, offline demo). Deliberately non-tech, general consumers.
export const GENERAL_PANEL = {
  audience: 'General consumers',
  segments: [
    { name: 'Young urban renters', roles: ['renter in a big city', 'freelancer', 'shift worker'], budgets: ['$0-10', '$10-50', '$50-200'], buyBase: 0.26, objections: ['price', 'trust', 'need', 'alternative'] },
    { name: 'Parents of young children', roles: ['working parent', 'stay-at-home parent', 'parent of two'], budgets: ['$0-10', '$10-50', '$50-200'], buyBase: 0.28, objections: ['price', 'trust', 'need', 'timing'] },
    { name: 'Older households', roles: ['retiree', 'empty-nester', 'grandparent'], budgets: ['$0-10', '$10-50', '$50-200'], buyBase: 0.2, objections: ['trust', 'complexity', 'need', 'alternative'] },
    { name: 'Students', roles: ['college student', 'high-school student', 'bootcamp learner'], budgets: ['$0-10', '$10-50', '$50-200'], buyBase: 0.22, objections: ['price', 'need', 'timing', 'alternative'] },
    { name: 'Office workers', roles: ['admin staff', 'sales rep', 'team lead'], budgets: ['$0-10', '$10-50', '$50-200'], buyBase: 0.27, objections: ['price', 'complexity', 'trust', 'need'] },
    { name: 'Small shop owners', roles: ['neighborhood shop owner', 'stall vendor', 'small service business owner'], budgets: ['$0-10', '$10-50', '$50-200'], buyBase: 0.25, objections: ['price', 'trust', 'complexity', 'timing'] },
  ],
  countries: { US: 25, IN: 15, ID: 12, BR: 10, GB: 8, DE: 6, NG: 8, PH: 6, MX: 5, JP: 5 },
};

export const isPresetId = (id) => typeof id === 'string' && Object.hasOwn(PRESETS, id);

// mulberry32: tiny deterministic PRNG.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted(map, r) {
  const entries = Object.entries(map);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [k, w] of entries) {
    x -= w;
    if (x <= 0) return k;
  }
  return entries[entries.length - 1][0];
}

function pick(arr, r) {
  return arr[Math.floor(r() * arr.length) % arr.length];
}

// Generated audience panels arrive pre-validated from lib/panel.js (Node/Worker side);
// makeBuyers only needs the shape: { segments: [{name, roles, budgets, buyBase, objections}],
// countries: {CC: weight} }. Segment keys are synthetic so the aggregation contract
// (free-form segmentName) never changes.
const CUSTOM_KEY = 'custom-';

export function makeBuyers({ count = 1000, preset = 'global', seed = Date.now(), panel = null } = {}) {
  const r = rng(seed);
  const useCustom = panel && Array.isArray(panel.segments) && panel.segments.length >= 2;
  const segMap = useCustom
    ? Object.fromEntries(panel.segments.map((_, i) => [`${CUSTOM_KEY}${i}`, 1]))
    : (PRESETS[preset] || PRESETS.global).segments;
  const countryMap = useCustom && panel.countries && Object.keys(panel.countries).length ? panel.countries : (PRESETS[preset] || PRESETS.global).countries;

  const buyers = [];
  for (let i = 0; i < count; i++) {
    const segKey = pickWeighted(segMap, r);
    const cc = pickWeighted(countryMap, r);
    const country = countryInfo(cc);
    const age = 18 + Math.floor(r() * 41);
    let seg;
    let def = null;
    if (useCustom && segKey.startsWith(CUSTOM_KEY)) {
      const d = panel.segments[Number(segKey.slice(CUSTOM_KEY.length))] || panel.segments[0];
      seg = { name: d.name, roles: d.roles, budgets: d.budgets };
      def = { buyBase: d.buyBase, objections: d.objections };
    } else {
      seg = SEGMENTS[segKey] || SEGMENTS['indie-hacker'];
    }
    const role = pick(seg.roles, r);
    const budget = pick(seg.budgets, r);
    const skepticism = pick(['low', 'medium', 'medium', 'high', 'high'], r);
    const priceSensitivity = pick(['low', 'medium', 'medium', 'high'], r);
    buyers.push({
      i,
      segment: segKey,
      segmentName: seg.name,
      country: cc,
      countryName: country.name,
      flag: country.flag,
      age,
      role,
      budget,
      skepticism,
      priceSensitivity,
      label: `${seg.name} · ${age} · ${country.flag}`,
      ...(def ? { def } : {}),
    });
  }
  return buyers;
}

// Country lookup: known table first, then any ISO-2 code via Intl.DisplayNames
// (a generated panel can name "farmers in Kenya" without falling back to tech presets).
const regionNames = (() => {
  try {
    return typeof Intl !== 'undefined' && Intl.DisplayNames ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
  } catch {
    return null;
  }
})();
const extraCountryCache = new Map();

export function countryInfo(cc) {
  const code = String(cc || '').toUpperCase();
  if (COUNTRIES[code]) return COUNTRIES[code];
  if (!extraCountryCache.has(code)) {
    let name = code || 'Unknown';
    try {
      name = (regionNames && regionNames.of(code)) || code;
    } catch {
      name = code;
    }
    extraCountryCache.set(code, { name, flag: '🌐' });
  }
  return extraCountryCache.get(code);
}

export function personaText(b) {
  const concerns =
    b.def && Array.isArray(b.def.objections) && b.def.objections.length
      ? ` Typical concerns: ${b.def.objections.slice(0, 4).join('; ')}.`
      : '';
  return `${b.age}y ${b.role} in ${b.countryName}. Segment: ${b.segmentName}. Monthly budget: ${b.budget}. Skepticism: ${b.skepticism}. Price sensitivity: ${b.priceSensitivity}.${concerns}`;
}
