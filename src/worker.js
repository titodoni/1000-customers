// Cloudflare Worker entry: same app, chunked fan-out so each invocation stays under
// the Workers subrequest limit. Static UI served from the ASSETS binding.

import { makeBuyers, personaText, GENERAL_PANEL, isPresetId } from '../lib/buyers.js';
import { aggregate, fallbackVerdict } from '../lib/aggregate.js';
import { buyerMessages, parseBuyerReply, verdictMessages, refineMessages, parseRefineReply } from '../lib/prompt.js';
import { demoBuyer, demoBuyerRng } from '../lib/demo.js';
import { fetchPitch } from '../lib/fetchpitch.js';
import { panelFor, panelGenerator, autoPanelFor, autoPanelGenerator, audienceSuggestFor, audienceSuggester, AUDIENCE_MAX } from '../lib/panel.js';

const DEFAULT_BUYERS = 1000;
const CHUNK_SIZE = 8; // Workers allows ~6 concurrent connections per host per invocation
const MAX_CHUNK_SIZE = 40;
const CONCURRENCY = 8;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

const MAX_BODY = 1 << 20;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 120;
const PAID_RATE_MAX = 12;
const rateBuckets = new Map();

function rateCheck(ip, paid) {
  const now = Date.now();
  let b = rateBuckets.get(ip);
  if (!b || now - b.start > RATE_WINDOW_MS) {
    b = { start: now, count: 0, paid: 0 };
    rateBuckets.set(ip, b);
    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets) if (now - v.start > RATE_WINDOW_MS) rateBuckets.delete(k);
    }
  }
  b.count++;
  if (paid) b.paid++;
  if (b.count > RATE_MAX) return 'Too many requests — try again in a minute';
  if (paid && b.paid > PAID_RATE_MAX) return 'Too many panel or whole-run requests — try again in a minute';
  return null;
}

async function readJson(req) {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > MAX_BODY) return { error: 'request body too large', status: 413 };
  let text = '';
  try {
    text = await req.text();
  } catch {
    return { error: 'invalid JSON body', status: 400 };
  }
  if (text.length > MAX_BODY) return { error: 'request body too large', status: 413 };
  try {
    const v = JSON.parse(text || '{}');
    return { body: v && typeof v === 'object' ? v : {} };
  } catch {
    return { error: 'invalid JSON body', status: 400 };
  }
}

const modeOf = (env) => (!env.FIREWORKS_API_KEY ? 'demo' : 'live');

function clampInt(v, min, max, dflt) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

async function chat(env, { messages, maxTokens = 160, temperature = 0.9, signal }) {
  const baseUrl = (env.FIREWORKS_BASE_URL || 'https://api.fireworks.ai/inference/v1').replace(/\/$/, '');
  const model = env.NEXUS_MODEL || 'auto';
  const body = {
    model,
    messages,
    max_tokens: maxTokens,
    temperature,
    reasoning_effort: 'none',
  };
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.FIREWORKS_API_KEY}`,
          'Content-Type': 'application/json',
          'X-Title': '1000 Customers Before You Ship',
        },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`upstream ${res.status}`);
        await sleep(400 * (attempt + 1));
        continue;
      }
      if (!res.ok) {
        const err = new Error(`upstream ${res.status}`);
        err.noRetry = true;
        throw err;
      }
      const data = await res.json();
      return { content: data?.choices?.[0]?.message?.content ?? '', model: data?.model || model };
    } catch (e) {
      lastErr = e;
      if (signal?.aborted || e?.noRetry) throw e;
      await sleep(400 * (attempt + 1));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr || new Error('upstream failed');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function askBuyer(env, pitch, persona, signal) {
  const { content, model } = await chat(env, { messages: buyerMessages(pitch, persona), signal });
  const parsed = parseBuyerReply(content);
  if (!parsed) throw new Error('unparseable buyer response');
  return { ...parsed, model };
}

async function pool(items, limit, worker, onDone, signal) {
  let next = 0;
  let active = 0;
  await new Promise((resolve) => {
    const launch = () => {
      if (signal?.aborted) {
        while (next < items.length) onDone(items[next++], null, 'aborted');
        if (active === 0) resolve();
        return;
      }
      while (active < limit && next < items.length) {
        const idx = next++;
        active++;
        worker(items[idx], idx)
          .then((r) => onDone(items[idx], r))
          .catch((e) => onDone(items[idx], null, e?.message || String(e)))
          .finally(() => {
            active--;
            if (next >= items.length && active === 0) resolve();
            else launch();
          });
      }
      if (next >= items.length && active === 0) resolve();
    };
    launch();
  });
}

async function handleChunk(req, env, body) {
  const preset = isPresetId(body.preset) ? body.preset : 'global';
  const count = clampInt(body.buyers ?? DEFAULT_BUYERS, 10, 2000, DEFAULT_BUYERS);
  const seed = Number.isFinite(Number(body.seed)) && body.seed > 0 ? Math.floor(Number(body.seed)) : Date.now() % 2 ** 31;
  const pitch = String(body.pitch || '').trim().slice(0, 4000);
  if (pitch.length < 20) return json({ error: 'pitch too short' }, 400);
  const chunkSize = clampInt(body.chunkSize, 1, MAX_CHUNK_SIZE, CHUNK_SIZE);
  const chunkIndex = clampInt(body.chunkIndex, 0, Math.max(0, Math.ceil(count / chunkSize) - 1), 0);
  const buyerPitch = pitch.slice(0, 800);
  const mode = modeOf(env);

  // Audience panel: one LLM call, cached per audience/pitch (in-flight dedup across parallel chunks).
  // Any failure or offline demo → neutral general-consumer panel (never tech presets).
  let panel = null;
  let panelInfo = null;
  const generalInfo = (extra) => ({
    audience: GENERAL_PANEL.audience,
    segments: GENERAL_PANEL.segments.length,
    fallback: true,
    general: true,
    note: extra.note || 'Could not build a panel — using a general consumer panel instead.',
    ...extra,
  });
  const audience = String(body.audience || '').trim().slice(0, AUDIENCE_MAX);
  if (body.generalPanel === true) {
    panel = GENERAL_PANEL;
  } else if (audience) {
    if (mode !== 'live') {
      panel = GENERAL_PANEL;
      panelInfo = generalInfo({ note: `Offline demo mode — custom panels need a live API key. Using a general consumer panel instead of “${audience}”.` });
    } else {
      const out = await panelFor(audience, panelGenerator((opts) => chat(env, opts)));
      if (out.fallback) {
        panel = GENERAL_PANEL;
        panelInfo = generalInfo({ note: out.note });
      } else {
        panel = out.panel;
        panelInfo = { audience: out.audience, segments: out.panel.segments.length, fallback: false, note: out.note };
      }
    }
  } else if (body.auto === true) {
    if (mode !== 'live') {
      panel = GENERAL_PANEL;
      panelInfo = generalInfo({ auto: true, note: 'Offline demo mode — auto panels need a live API key. Using a general consumer panel instead.' });
    } else {
      const out = await autoPanelFor(pitch, autoPanelGenerator((opts) => chat(env, opts)));
      if (out.fallback) {
        panel = GENERAL_PANEL;
        panelInfo = generalInfo({ auto: true, note: out.note });
      } else {
        panel = out.panel;
        panelInfo = { auto: true, audience: out.panel.audience, segments: out.panel.segments.length, fallback: false, note: out.note };
      }
    }
  }
  const buyers = makeBuyers({ count, preset, seed, panel }).slice(chunkIndex * chunkSize, chunkIndex * chunkSize + chunkSize);

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(enc.encode(JSON.stringify(obj) + '\n'));
      send({ type: 'meta', mode, model: mode === 'live' ? env.NEXUS_MODEL || 'auto' : 'offline-sim', chunkIndex, chunkSize: buyers.length, ...(panelInfo ? { panel: panelInfo } : {}) });
      try {
        if (mode === 'demo') {
          // per-buyer RNG: identical answers regardless of chunk size / chunk index
          for (const b of buyers) send({ type: 'buyer', ...demoBuyer(b, demoBuyerRng(seed, b.i)) });
        } else {
          const runOne = async (b) => ({
            ...(await askBuyer(env, buyerPitch, personaText(b), req.signal)),
            segmentName: b.segmentName,
            countryName: b.countryName,
            flag: b.flag,
            age: b.age,
            role: b.role,
            budget: b.budget,
          });
          // up to 3 passes: cold starts and upstream hiccups should not cost buyers
          let pending = buyers;
          let lastErrors = [];
          for (let pass = 0; pass < 3 && pending.length; pass++) {
            if (req.signal?.aborted) break;
            const failed = [];
            await pool(
              pending,
              Math.min(CONCURRENCY, pending.length),
              runOne,
              (b, r, err) => {
                if (r) send({ type: 'buyer', i: b.i, ...r });
                else failed.push({ b, err });
              },
              req.signal,
            );
            lastErrors = failed;
            pending = failed.map((f) => f.b);
            if (req.signal?.aborted) { pending = []; lastErrors = []; break; }
            if (pending.length) await sleep(500 * (pass + 1));
          }
          for (const f of lastErrors) send({ type: 'fail', i: f.b.i, error: f.err });
        }
        send({ type: 'chunkdone', chunkIndex });
      } catch (e) {
        send({ type: 'error', msg: e?.message || 'chunk failed' });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
    },
  });
}

async function handlePanel(req, env, body) {
  const audience = String(body.audience || '').trim().slice(0, AUDIENCE_MAX);
  const generalReply = (extra) => ({
    audience: GENERAL_PANEL.audience,
    panel: GENERAL_PANEL,
    segments: GENERAL_PANEL.segments.length,
    fallback: true,
    general: true,
    cached: false,
    ...extra,
  });
  if (body.auto === true && !audience) {
    const pitch = String(body.pitch || '').trim().slice(0, 2000);
    if (pitch.length < 20) return json({ error: 'pitch too short' }, 400);
    if (modeOf(env) !== 'live') {
      return json(
        generalReply({
          auto: true,
          demo: true,
          note: 'Offline demo mode — auto panels need a live API key. Using a general consumer panel instead.',
        }),
      );
    }
    const out = await autoPanelFor(pitch, autoPanelGenerator((opts) => chat(env, opts)));
    if (out.fallback) return json(generalReply({ auto: true, note: out.note }));
    return json({ auto: true, ...out });
  }
  if (audience.length < 2) return json({ error: 'audience too short' }, 400);
  if (modeOf(env) !== 'live') {
    return json(
      generalReply({
        demo: true,
        note: `Offline demo mode — custom panels need a live API key. Using a general consumer panel instead of “${audience}”.`,
      }),
    );
  }
  try {
    const out = await panelFor(audience, panelGenerator((opts) => chat(env, opts)));
    if (out.fallback) return json(generalReply({ note: out.note }));
    return json(out);
  } catch {
    return json(generalReply({ note: `Could not build a panel for “${audience}” — using a general consumer panel instead.` }));
  }
}

async function handleAudiences(req, env, body) {
  const pitch = String(body.pitch || '').trim().slice(0, 2000);
  if (pitch.length < 20) return json({ error: 'Write your pitch first — audience suggestions come from it.' }, 400);
  if (modeOf(env) !== 'live') {
    return json({
      audiences: null,
      fallback: true,
      cached: false,
      note: 'Offline demo — audience suggestions need a live API key. Type an audience or leave empty to let AI decide from your pitch.',
    });
  }
  return json(await audienceSuggestFor(pitch, audienceSuggester((opts) => chat(env, opts))));
}

async function handleRefine(req, env, body) {
  const text = String(body.text || '').trim().slice(0, 2000);
  if (text.length < 8) return json({ error: 'Write a few words about the product first — rough notes are fine' }, 400);
  if (modeOf(env) !== 'live') {
    return json({ pitch: null, fallback: true, note: 'Offline demo — Refine with AI needs a live API key. Write the pitch yourself.' });
  }
  try {
    const { content } = await chat(env, { messages: refineMessages(text), maxTokens: 400, temperature: 0.5, signal: req.signal });
    const pitch = parseRefineReply(content);
    if (!pitch || pitch.length < 20) throw new Error('no usable pitch');
    return json({ pitch });
  } catch {
    return json({ error: 'Could not refine the pitch — try again or write it yourself.' }, 502);
  }
}

async function handlePitch(req, body) {
  try {
    const pitch = await fetchPitch(String(body.url || '').trim());
    return json({ pitch });
  } catch (e) {
    return json({ error: e.message }, 400);
  }
}

async function handleVerdict(req, env, body) {
  const stats = body.stats;
  if (!stats || !stats.total || !Array.isArray(stats.bySegment) || !Array.isArray(stats.objections)) return json({ error: 'no stats' }, 400);
  let verdict = fallbackVerdict(stats);
  if (modeOf(env) === 'live') {
    try {
      const { content } = await chat(env, { messages: verdictMessages(stats), maxTokens: 120, temperature: 0.7, signal: req.signal });
      const v = content.trim().replace(/^["“]|["”]$/g, '').slice(0, 160);
      if (v) verdict = v;
    } catch { /* fallback */ }
  }
  return json({ verdict });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
      }
      if (url.pathname === '/api/health') {
        if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405);
        return json({
          ok: true,
          mode: modeOf(env),
          model: env.NEXUS_MODEL || 'auto',
          buyers: DEFAULT_BUYERS,
          concurrency: CONCURRENCY,
          chunkSize: CHUNK_SIZE,
          chunkParallel: 6,
        });
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        const origin = req.headers.get('origin');
        if (origin) {
          let ok = false;
          try { ok = new URL(origin).host === url.host; } catch { ok = false; }
          if (!ok) return json({ error: 'cross-origin requests are not allowed' }, 403);
        }
        const paid = url.pathname === '/api/panel' || url.pathname === '/api/refine' || url.pathname === '/api/audiences';
        const limited = rateCheck(req.headers.get('cf-connecting-ip') || 'unknown', paid);
        if (limited) return json({ error: limited }, 429);
        // await: without it a rejected handler promise escapes the try/catch and becomes a 500
        if (url.pathname === '/api/run') {
          return json({ error: 'Use /api/chunk on the Workers deployment (subrequest limits).' }, 400);
        }
        const parsed = await readJson(req);
        if (parsed.error) return json({ error: parsed.error }, parsed.status);
        if (url.pathname === '/api/chunk') return await handleChunk(req, env, parsed.body);
        if (url.pathname === '/api/panel') return await handlePanel(req, env, parsed.body);
        if (url.pathname === '/api/audiences') return await handleAudiences(req, env, parsed.body);
        if (url.pathname === '/api/refine') return await handleRefine(req, env, parsed.body);
        if (url.pathname === '/api/pitch') return await handlePitch(req, parsed.body);
        if (url.pathname === '/api/verdict') return await handleVerdict(req, env, parsed.body);
      }
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: e?.message || 'bad request' }, 400);
    }
  },
};
