// Audience-aware panel generation: one LLM call turns "housewives in Indonesia"
// into 6-8 sub-segments + a country mix. Never fails a run: invalid JSON, timeout
// or API error falls back to the selected preset with a note.
// Cache keyed by normalized audience text so repeat runs never pay again.

import { extractJson, panelMessages, autoPanelMessages, audienceSuggestMessages, parseAudienceSuggestions } from './prompt.js';

export const AUDIENCE_MAX = 120;

export function normalizeAudience(text) {
  return String(text || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, AUDIENCE_MAX);
}

function cleanStr(v, max) {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  return s ? s.slice(0, max) : null;
}

// Validate raw LLM panel JSON against the segment schema.
// Returns a normalized panel or null. Free-form segment names are kept as-is.
// If the audience text names a country, the panel's country mix must include it —
// stops a model from copying example countries when the audience is unambiguous.
const COUNTRY_HINTS = [
  [/indonesi/i, 'ID'],
  [/\bbrazil(ian)?\b/i, 'BR'],
  [/\bindia\b|\bindian\b/i, 'IN'],
  [/\bnigeria/i, 'NG'],
  [/\bphilippines\b|\bfilipino\b/i, 'PH'],
  [/\bvietnam/i, 'VN'],
  [/\bmalaysia/i, 'MY'],
  [/\bsingapore/i, 'SG'],
  [/\bjapan/i, 'JP'],
  [/\bgerman(y|ic)?\b|\bdeutsch/i, 'DE'],
  [/\bfrance\b|\bfrench\b/i, 'FR'],
  [/\bmexic(o|an)\b/i, 'MX'],
  [/\bcanada\b|\bcanadian\b/i, 'CA'],
  [/\baustralia/i, 'AU'],
  [/\buk\b|\bunited kingdom\b|\bbritain\b|\bbritish\b/i, 'GB'],
  [/\busa\b|\bu\.s\.|\bunited states\b|\bamerica\b/i, 'US'],
  [/\bkenya\b/i, 'KE'],
  [/\bsouth africa\b/i, 'ZA'],
  [/\bturkey\b|\btürkiye\b/i, 'TR'],
  [/\bpoland\b|\bpole\b/i, 'PL'],
  [/\bspain\b|\bspanish\b/i, 'ES'],
  [/\buae\b|\bdubai\b/i, 'AE'],
];

export function validatePanel(raw, audience) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const segmentsIn = Array.isArray(raw.segments) ? raw.segments : [];
  const segments = [];
  for (const s of segmentsIn.slice(0, 12)) {
    if (!s || typeof s !== 'object') continue;
    const name = cleanStr(s.name, 60);
    const roles = (Array.isArray(s.roles) ? s.roles : []).map((x) => cleanStr(x, 60)).filter(Boolean).slice(0, 6);
    const budgets = (Array.isArray(s.budgets) ? s.budgets : []).map((x) => cleanStr(x, 40)).filter(Boolean).slice(0, 4);
    const objections = (Array.isArray(s.objections) ? s.objections : []).map((x) => cleanStr(x, 80)).filter(Boolean).slice(0, 6);
    const buyBase = Number(s.buyBase);
    if (!name || roles.length < 2 || budgets.length < 2 || objections.length < 2) continue;
    segments.push({
      name,
      roles,
      budgets,
      objections,
      buyBase: Math.min(0.6, Math.max(0.05, Number.isFinite(buyBase) ? buyBase : 0.25)),
    });
    if (segments.length >= 8) break;
  }
  if (segments.length < 6) return null;

  const countriesIn = raw.countries && typeof raw.countries === 'object' ? raw.countries : null;
  if (!countriesIn) return null;
  const countries = {};
  let total = 0;
  for (const [cc, w] of Object.entries(countriesIn)) {
    const code = String(cc).trim().toUpperCase();
    const weight = Number(w);
    // accept any ISO-2 alpha code (not just the 21 built-in ones): Kenya, Nigeria, etc.
    if (!/^[A-Z]{2}$/.test(code) || !Number.isFinite(weight) || weight <= 0) continue;
    countries[code] = weight;
    total += weight;
  }
  if (!total) return null;
  for (const code of Object.keys(countries)) {
    countries[code] = Math.max(1, Math.round((countries[code] / total) * 100));
  }

  // audience names a country → panel mix must include it
  const aud = String(audience || '');
  const hinted = COUNTRY_HINTS.filter(([re]) => re.test(aud)).map(([, code]) => code);
  if (hinted.length && !hinted.some((code) => code in countries)) return null;

  return { audience: aud.trim().slice(0, AUDIENCE_MAX), segments, countries };
}

// Wrap a chat({messages, maxTokens, temperature, signal}) function into a panel generator.
export function panelGenerator(chatFn, { timeoutMs = 45000 } = {}) {
  return async ({ audience }) => {
    const signal = timeoutMs && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
    const { content } = await chatFn({ messages: panelMessages(audience), maxTokens: 2000, temperature: 0.7, signal });
    const panel = validatePanel(extractJson(content), audience);
    if (!panel) throw new Error('invalid panel JSON');
    return panel;
  };
}

// Wrap a chat function into an auto-panel generator (pitch → inferred audience + panel).
export function autoPanelGenerator(chatFn, { timeoutMs = 45000 } = {}) {
  return async ({ pitch }) => {
    const signal = timeoutMs && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
    const { content } = await chatFn({ messages: autoPanelMessages(pitch), maxTokens: 2200, temperature: 0.7, signal });
    const raw = extractJson(content);
    const audience = String(raw?.audience ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
    if (!audience || audience.length < 3) throw new Error('invalid auto panel audience');
    const panel = validatePanel(raw, audience);
    if (!panel) throw new Error('invalid auto panel JSON');
    return panel;
  };
}

const autoCache = new Map(); // normalized pitch -> { panel, fallback, note } (LRU)
const AUTO_CACHE_MAX = 200;

export function clearAutoCache() {
  autoCache.clear();
}

const normalizePitchKey = (pitch) =>
  String(pitch || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 800);

// Pitch → auto panel (audience inferred from the pitch). Cached per normalized pitch; never throws.
export async function autoPanelFor(pitch, generate) {
  const key = normalizePitchKey(pitch);
  if (!key) return { audience: '', panel: null, fallback: true, cached: false, note: 'Write a pitch first.' };
  const hit = autoCache.get(key);
  if (hit) return { ...hit, cached: true };
  try {
    if (typeof generate !== 'function') throw new Error('unavailable');
    const panel = await generate({ pitch: key });
    if (!panel || !panel.segments || !panel.audience) throw new Error('invalid');
    const result = {
      audience: panel.audience,
      panel,
      fallback: false,
      note: `Auto panel from your pitch: ${panel.segments.length} sub-segments of “${panel.audience}”.`,
    };
    autoCache.set(key, result);
    while (autoCache.size > AUTO_CACHE_MAX) autoCache.delete(autoCache.keys().next().value);
    // Also make the inferred panel reusable by its audience text, so Compare variant B
    // (same audience, edited pitch) gets the identical panel and the identical personas.
    const akey = normalizeAudience(panel.audience);
    if (akey) {
      panelCache.set(akey, {
        audience: panel.audience,
        panel,
        fallback: false,
        note: `Custom panel: ${panel.segments.length} sub-segments of “${panel.audience}”.`,
      });
      while (panelCache.size > PANEL_CACHE_MAX) panelCache.delete(panelCache.keys().next().value);
    }
    return { ...result, cached: false };
  } catch {
    return {
      audience: '',
      panel: null,
      fallback: true,
      cached: false,
      note: 'Could not build a panel from your pitch — using a general consumer panel instead.',
    };
  }
}

// Wrap a chat function into an audience-suggestion generator (pitch → 3-4 audiences).
export function audienceSuggester(chatFn, { timeoutMs = 30000 } = {}) {
  return async ({ pitch }) => {
    const signal = timeoutMs && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
    const { content } = await chatFn({ messages: audienceSuggestMessages(pitch), maxTokens: 500, temperature: 0.6, signal });
    const list = parseAudienceSuggestions(content);
    if (!list) throw new Error('invalid audience suggestions');
    return list;
  };
}

const suggestCache = new Map(); // normalized pitch -> { audiences, fallback, note } (LRU)
const SUGGEST_CACHE_MAX = 200;

export function clearSuggestCache() {
  suggestCache.clear();
}

// Pitch → suggested audiences. Cached per normalized pitch; never throws.
export async function audienceSuggestFor(pitch, generate) {
  const key = String(pitch || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 800);
  if (!key) return { audiences: null, fallback: true, cached: false, note: 'Write a pitch first.' };
  const hit = suggestCache.get(key);
  if (hit) return { ...hit, cached: true };
  try {
    if (typeof generate !== 'function') throw new Error('unavailable');
    const list = await generate({ pitch: key });
    if (!list || !list.length) throw new Error('empty');
    const result = { audiences: list, fallback: false, note: `Suggested ${list.length} audiences from your pitch.` };
    suggestCache.set(key, result);
    while (suggestCache.size > SUGGEST_CACHE_MAX) suggestCache.delete(suggestCache.keys().next().value);
    return { ...result, cached: false };
  } catch {
    return {
      audiences: null,
      fallback: true,
      cached: false,
      note: 'Could not suggest audiences — type one yourself or leave empty to let AI decide from your pitch.',
    };
  }
}

async function buildPanelEntry(display, generate) {
  try {
    if (typeof generate !== 'function') throw new Error('panel generation unavailable');
    const panel = await generate({ audience: display });
    if (!panel || !Array.isArray(panel.segments) || panel.segments.length < 6) throw new Error('invalid panel');
    return {
      audience: display,
      panel,
      fallback: false,
      note: `Custom panel: ${panel.segments.length} sub-segments of “${display}”.`,
    };
  } catch {
    return {
      audience: display,
      panel: null,
      fallback: true,
      note: `Could not build a panel for “${display}” — using a general consumer panel instead.`,
    };
  }
}

const panelCache = new Map(); // normalized audience -> { audience, panel, fallback, note } (LRU)
const inFlight = new Map(); // normalized audience -> Promise (dedupes parallel chunks)
const PANEL_CACHE_MAX = 500;

export function clearPanelCache() {
  panelCache.clear();
  inFlight.clear();
}

// Resolve the panel for an audience. Successes are cached forever (LRU-bounded);
// failures are not cached so a later run can retry. Never throws.
export async function panelFor(audience, generate) {
  const display = String(audience || '').trim().slice(0, AUDIENCE_MAX);
  const key = normalizeAudience(display);
  if (!key) {
    return { audience: display, panel: null, fallback: true, cached: false, note: 'No audience given — leave empty to let AI decide from the pitch.' };
  }
  const hit = panelCache.get(key);
  if (hit) return { ...hit, cached: true };
  if (inFlight.has(key)) return { ...(await inFlight.get(key)), cached: true };

  const p = buildPanelEntry(display, generate).finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  const result = await p;
  if (!result.fallback) {
    panelCache.set(key, result);
    while (panelCache.size > PANEL_CACHE_MAX) panelCache.delete(panelCache.keys().next().value);
  }
  return { ...result, cached: false };
}
