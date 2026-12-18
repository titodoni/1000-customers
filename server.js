#!/usr/bin/env node
// 1000 Customers Before You Ship — zero-dependency Node server (local + self-host).
// Static UI + streaming endpoints. Keys only from env.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookup as dnsLookup } from 'node:dns/promises';
import { loadEnv } from './lib/env.js';
import { makeBuyers, personaText, GENERAL_PANEL, isPresetId } from './lib/buyers.js';
import { askBuyer, verdictLine, pool, hasKey, config, chat } from './lib/llm.js';
import { aggregate, fallbackVerdict, shareText } from './lib/aggregate.js';
import { demoBuyer, demoBuyerRng, demoRng } from './lib/demo.js';
import { fetchPitch } from './lib/fetchpitch.js';
import { panelFor, panelGenerator, autoPanelFor, autoPanelGenerator, audienceSuggestFor, audienceSuggester, AUDIENCE_MAX } from './lib/panel.js';
import { refineMessages, parseRefineReply } from './lib/prompt.js';

loadEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const LIB = path.join(__dirname, 'lib');
const PORT = Number(process.env.PORT) || 8787;
const MAX_BODY = 1 << 20;
const DEFAULT_BUYERS = clampInt(process.env.BUYERS, 10, 2000, 1000);
const BROWSER_LIB = new Set(['aggregate.js', 'buyers.js', 'prompt.js', 'demo.js']);

function clampInt(v, min, max, dflt) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

async function serveFile(res, root, rel) {
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const st = await stat(file);
    if (st.isDirectory()) throw new Error('dir');
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
      'content-length': st.size,
    });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  }
}

async function serveStatic(req, res, pathname) {
  if (pathname.startsWith('/lib/')) {
    const name = pathname.slice('/lib/'.length);
    if (!BROWSER_LIB.has(name)) { res.writeHead(404).end(); return; }
    return serveFile(res, LIB, name);
  }
  return serveFile(res, PUBLIC, pathname === '/' ? 'index.html' : pathname);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        // reject cleanly (413) instead of destroying the socket mid-request
        const err = new Error('request body too large');
        err.status = 413;
        reject(err);
        req.removeAllListeners('data');
        req.removeAllListeners('end');
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        resolve(v && typeof v === 'object' ? v : {});
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const mode = () => (process.env.DEMO === '1' || !hasKey() ? 'demo' : 'live');

// DNS-aware pitch fetch: block hostnames that resolve to private/loopback addresses.
const resolveHost = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((r) => r.address);
const fetchPitchSafe = (url) => fetchPitch(url, 8000, { lookup: resolveHost });

// Abuse guard: per-IP fixed-window limits. A full 1000-buyer run is ~28 requests;
// panel generation and whole-swarm runs are paid LLM calls, so they get a tighter bucket.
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

// Browsers send Origin on cross-site POSTs; reject any origin that is not this host.
// Requests without Origin (curl, server-side) pass through.
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

// Resolve the panel:
// - explicit `audience` → custom panel (LLM, cached)
// - `auto` + pitch → panel inferred from the pitch (LLM, cached)
// - `general` → neutral general-consumer panel (used when the browser already got a fallback)
// - none → caller's hidden preset (API/deep-link power path)
// Failure or offline demo falls back to the neutral general-consumer panel, never tech presets.
const panelGen = () => (mode() === 'live' ? panelGenerator(chat) : null);
const generalInfo = (extra) => ({
  audience: GENERAL_PANEL.audience,
  segments: GENERAL_PANEL.segments.length,
  fallback: true,
  general: true,
  note: extra.note || 'Could not build a panel — using a general consumer panel instead.',
  ...extra,
});

async function resolvePanel(audience, { auto = false, pitch = '', general = false } = {}) {
  if (general) return { panel: GENERAL_PANEL, info: null };
  const trimmed = String(audience || '').trim().slice(0, AUDIENCE_MAX);
  if (trimmed) {
    if (mode() !== 'live') {
      return {
        panel: GENERAL_PANEL,
        info: generalInfo({ note: `Offline demo mode — custom panels need a live API key. Using a general consumer panel instead of “${trimmed}”.` }),
      };
    }
    const out = await panelFor(trimmed, panelGen());
    if (out.fallback) return { panel: GENERAL_PANEL, info: generalInfo({ note: out.note }) };
    return {
      panel: out.panel,
      info: { audience: out.audience, segments: out.panel.segments.length, fallback: false, note: out.note },
    };
  }
  if (!auto) return { panel: null, info: null };
  // default path: infer the audience from the pitch (one call, cached per pitch)
  if (mode() !== 'live') {
    return {
      panel: GENERAL_PANEL,
      info: generalInfo({ auto: true, note: 'Offline demo mode — auto panels need a live API key. Using a general consumer panel instead.' }),
    };
  }
  const out = await autoPanelFor(pitch, autoPanelGenerator(chat));
  if (out.fallback) return { panel: GENERAL_PANEL, info: generalInfo({ auto: true, note: out.note }) };
  return {
    panel: out.panel,
    info: {
      auto: true,
      audience: out.panel.audience,
      segments: out.panel.segments.length,
      fallback: false,
      note: out.note,
    },
  };
}

function runParams(body) {
  const preset = isPresetId(body.preset) ? body.preset : 'global';
  const count = clampInt(body.buyers ?? DEFAULT_BUYERS, 10, 2000, DEFAULT_BUYERS);
  const seed = Number.isFinite(Number(body.seed)) && body.seed > 0 ? Math.floor(Number(body.seed)) : Date.now() % 2 ** 31;
  return { preset, count, seed };
}

// POST /api/chunk — one slice of the swarm, streamed as NDJSON (used by the browser).
async function handleChunk(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    res.writeHead(e.status || 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
    return;
  }
  const { preset, count, seed } = runParams(body);
  const pitch = String(body.pitch || '').trim().slice(0, 4000);
  if (pitch.length < 20) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'pitch too short' }));
    return;
  }
  // buyers only need the core value prop; keeps 1000 calls inside token-rate limits
  const buyerPitch = pitch.slice(0, 800);
  const chunkSize = clampInt(body.chunkSize, 1, 200, 40);
  const chunkIndex = clampInt(body.chunkIndex, 0, Math.max(0, Math.ceil(count / chunkSize) - 1), 0);
  const { panel, info: panelInfo } = await resolvePanel(body.audience, {
    auto: Boolean(body.auto),
    pitch,
    general: body.generalPanel === true,
  });
  const buyers = makeBuyers({ count, preset, seed, panel }).slice(chunkIndex * chunkSize, chunkIndex * chunkSize + chunkSize);

  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  });
  const send = (obj) => res.write(JSON.stringify(obj) + '\n');
  const m = mode();
  send({ type: 'meta', mode: m, model: m === 'live' ? config().model : 'offline-sim', chunkIndex, chunkSize: buyers.length, ...(panelInfo ? { panel: panelInfo } : {}) });

  try {
    if (m === 'demo') {
      // per-buyer RNG: identical answers regardless of chunk size / completion order
      for (const b of buyers) send({ type: 'buyer', ...demoBuyer(b, demoBuyerRng(seed, b.i)) });
    } else {
      const signal = AbortSignal.any([reqAbortSignal(req, res), AbortSignal.timeout(5 * 60 * 1000)]);
      await pool(
        buyers,
        Math.min(config().concurrency, buyers.length || 1),
        async (b) => ({
          ...(await askBuyer({ pitch: buyerPitch, persona: personaText(b), signal })),
          segmentName: b.segmentName,
          countryName: b.countryName,
          flag: b.flag,
          age: b.age,
          role: b.role,
          budget: b.budget,
        }),
        (b, idx, r) => {
          if (r.ok) send({ type: 'buyer', i: b.i, ...r.value });
          else send({ type: 'fail', i: b.i, error: r.error });
        },
        signal,
      );
    }
    send({ type: 'chunkdone', chunkIndex });
  } catch (e) {
    send({ type: 'error', msg: e?.message || 'chunk failed' });
  } finally {
    res.end();
  }
}

// POST /api/run — whole swarm in one stream (curl / single-request hosts).
async function handleRun(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    body = null;
    res.writeHead(e.status || 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
    return;
  }
  const { preset, count, seed } = runParams(body || {});
  const url = String(body.url || '').trim();
  let pitch = String(body.pitch || '').trim().slice(0, 6000);

  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  });
  const send = (obj) => {
    if (!closed.value) res.write(JSON.stringify(obj) + '\n');
  };
  const closed = { value: false };
  res.on('close', () => { closed.value = !res.writableEnded; });

  try {
    if (url) {
      send({ type: 'status', msg: `Fetching ${url} …` });
      try {
        const page = await fetchPitchSafe(url);
        pitch = pitch ? `${pitch}\n\n--- Landing page ${url} ---\n${page}` : page;
      } catch (e) {
        send({ type: 'warn', msg: `Could not fetch URL (${e.message}). Using pitch text only.` });
      }
    }
    if (!pitch || pitch.length < 20) {
      send({ type: 'error', msg: 'Give me a pitch (20+ chars) or a landing page URL.' });
      res.end();
      return;
    }
    pitch = pitch.slice(0, 4000);

    const m = mode();
    if (String(body.audience || '').trim()) {
      send({ type: 'status', msg: `Building a panel for “${String(body.audience).trim().slice(0, AUDIENCE_MAX)}”…` });
    }
    const { panel, info: panelInfo } = await resolvePanel(body.audience, {
      auto: Boolean(body.auto),
      pitch,
      general: body.generalPanel === true,
    });
    if (panelInfo) send({ type: panelInfo.fallback ? 'warn' : 'status', msg: panelInfo.note });
    const buyers = makeBuyers({ count, preset, seed, panel });
    send({ type: 'run', total: count, seed, preset, mode: m, model: m === 'live' ? config().model : 'offline-sim' });

    const results = new Array(count);
    let done = 0;
    const onDone = (buyer, idx, r) => {
      done++;
      results[idx] = r;
      if (r.ok) send({ type: 'buyer', i: buyer.i, persona: { segmentName: buyer.segmentName, countryName: buyer.countryName, flag: buyer.flag, age: buyer.age }, segmentName: buyer.segmentName, countryName: buyer.countryName, flag: buyer.flag, age: buyer.age, role: buyer.role, budget: buyer.budget, ...r.value, done });
      else if (done % 50 === 0) send({ type: 'progress', done });
    };

    if (m === 'demo') {
      const r = demoRng(seed); // pacing only — answers use the per-buyer RNG
      const pacingSignal = reqAbortSignal(req, res);
      // paced so the counter visibly climbs (~12s for 1000) — good for the demo video
      await pool(buyers, Math.min(24, Math.max(6, Math.ceil(count / 40))), async (b) => {
        await sleep(80 + Math.floor(r() * 380), pacingSignal);
        return demoBuyer(b, demoBuyerRng(seed, b.i));
      }, onDone, pacingSignal);
    } else {
      const signal = AbortSignal.any([reqAbortSignal(req, res), AbortSignal.timeout(10 * 60 * 1000)]);
      await pool(
        buyers,
        config().concurrency,
        async (b) => ({
          ...(await askBuyer({ pitch, persona: personaText(b), signal })),
          segmentName: b.segmentName,
          countryName: b.countryName,
          flag: b.flag,
          age: b.age,
          role: b.role,
          budget: b.budget,
        }),
        onDone,
        signal,
      );
      if (closed.value) return;
    }

    const stats = aggregate(results);
    send({ type: 'stats', stats });

    let verdict = fallbackVerdict(stats);
    if (m === 'live' && stats.total > 0) {
      try {
        const v = await verdictLine({ stats });
        if (v) verdict = v;
      } catch { /* keep fallback */ }
    }
    send({ type: 'verdict', verdict });
    send({ type: 'done', shareText: shareText({ pitch, stats, verdict, seed, mode: m }) });
  } catch (e) {
    if (!closed.value) send({ type: 'error', msg: e?.message || 'Run failed' });
  } finally {
    res.end();
  }
}

// POST /api/panel — audience text → generated segment panel (one LLM call, cached per audience).
async function handlePanel(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    res.writeHead(e.status || 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
    return;
  }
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
    if (pitch.length < 20) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'pitch too short' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' });
    if (mode() !== 'live') {
      res.end(
        JSON.stringify(
          generalReply({
            auto: true,
            demo: true,
            note: 'Offline demo mode — auto panels need a live API key. Using a general consumer panel instead.',
          }),
        ),
      );
      return;
    }
    const out = await autoPanelFor(pitch, autoPanelGenerator(chat));
    if (out.fallback) {
      res.end(JSON.stringify(generalReply({ auto: true, note: out.note })));
      return;
    }
    res.end(JSON.stringify({ auto: true, ...out }));
    return;
  }
  if (audience.length < 2) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'audience too short' }));
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' });
  if (mode() !== 'live') {
    res.end(
      JSON.stringify(
        generalReply({
          demo: true,
          note: `Offline demo mode — custom panels need a live API key. Using a general consumer panel instead of “${audience}”.`,
        }),
      ),
    );
    return;
  }
  try {
    const out = await panelFor(audience, panelGen());
    if (out.fallback) {
      res.end(JSON.stringify(generalReply({ note: out.note })));
      return;
    }
    res.end(JSON.stringify(out));
  } catch {
    res.end(JSON.stringify(generalReply({ note: `Could not build a panel for “${audience}” — using a general consumer panel instead.` })));
  }
}

// POST /api/audiences — pitch → 3-4 suggested audience panels (one Nexus Auto call, cached).
async function handleAudiences(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    res.writeHead(e.status || 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
    return;
  }
  const pitch = String(body.pitch || '').trim().slice(0, 2000);
  if (pitch.length < 20) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Write your pitch first — audience suggestions come from it.' }));
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' });
  if (mode() !== 'live') {
    res.end(
      JSON.stringify({
        audiences: null,
        fallback: true,
        cached: false,
        note: 'Offline demo — audience suggestions need a live API key. Type an audience or leave empty to let AI decide from your pitch.',
      }),
    );
    return;
  }
  const out = await audienceSuggestFor(pitch, audienceSuggester(chat));
  res.end(JSON.stringify(out));
}

// POST /api/refine — rough idea → precise pitch (one Nexus Auto call).
async function handleRefine(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    res.writeHead(e.status || 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
    return;
  }
  const text = String(body.text || '').trim().slice(0, 2000);
  if (text.length < 8) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Write a few words about the product first — rough notes are fine' }));
    return;
  }
  if (mode() !== 'live') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ pitch: null, fallback: true, note: 'Offline demo — Refine with AI needs a live API key. Write the pitch yourself.' }));
    return;
  }
  try {
    const signal = AbortSignal.timeout(25000);
    const { content } = await chat({ messages: refineMessages(text), maxTokens: 400, temperature: 0.5, signal });
    const pitch = parseRefineReply(content);
    if (!pitch || pitch.length < 20) throw new Error('no usable pitch');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ pitch }));
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Could not refine the pitch — try again or write it yourself.' }));
  }
}

// POST /api/pitch — landing page URL → clean pitch text.
async function handlePitch(req, res) {
  const body = await readJson(req);
  try {
    const pitch = await fetchPitchSafe(String(body.url || '').trim());
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ pitch }));
  } catch (e) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
}

// POST /api/verdict — aggregate stats → one verdict line.
async function handleVerdict(req, res) {
  const body = await readJson(req).catch(() => null);
  const stats = body && body.stats;
  if (!stats || !stats.total || !Array.isArray(stats.bySegment) || !Array.isArray(stats.objections)) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'no stats' }));
    return;
  }
  let verdict = fallbackVerdict(stats);
  if (mode() === 'live') {
    try {
      const v = await verdictLine({ stats });
      if (v) verdict = v;
    } catch { /* fallback */ }
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ verdict }));
}

function reqAbortSignal(req, res) {
  const c = new AbortController();
  // fires on a premature disconnect (client closed before the response finished);
  // a normal res.end() also emits 'close', hence the writableEnded check
  res.on('close', () => {
    if (!res.writableEnded) c.abort();
  });
  return c.signal;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'POST' && u.pathname.startsWith('/api/')) {
      if (!originAllowed(req)) {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'cross-origin requests are not allowed' }));
        return;
      }
      const paid =
        u.pathname === '/api/panel' ||
        u.pathname === '/api/run' ||
        u.pathname === '/api/refine' ||
        u.pathname === '/api/audiences';
      const limited = rateCheck(req.socket.remoteAddress || 'unknown', paid);
      if (limited) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: limited }));
        return;
      }
    }
    if (req.method === 'POST' && u.pathname === '/api/run') return await handleRun(req, res);
    if (req.method === 'POST' && u.pathname === '/api/chunk') return await handleChunk(req, res);
    if (req.method === 'POST' && u.pathname === '/api/panel') return await handlePanel(req, res);
    if (req.method === 'POST' && u.pathname === '/api/audiences') return await handleAudiences(req, res);
    if (req.method === 'POST' && u.pathname === '/api/refine') return await handleRefine(req, res);
    if (req.method === 'POST' && u.pathname === '/api/pitch') return await handlePitch(req, res);
    if (req.method === 'POST' && u.pathname === '/api/verdict') return await handleVerdict(req, res);
    if (req.method === 'GET' && u.pathname === '/api/health') {
      const c = config();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        mode: mode(),
        model: c.model,
        buyers: DEFAULT_BUYERS,
        concurrency: c.concurrency,
        chunkSize: 40,
        chunkParallel: clampInt(process.env.CHUNK_PARALLEL, 1, 32, 8),
      }));
      return;
    }
    if (req.method === 'GET') return await serveStatic(req, res, decodeURIComponent(u.pathname));
    res.writeHead(405).end();
  } catch (e) {
    if (!res.headersSent) {
      res.writeHead(e?.status || 400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: e?.message || 'bad request' }));
    } else {
      res.end();
    }
  }
});

server.listen(PORT, () => {
  const c = config();
  console.log(`1000 Customers Before You Ship → http://localhost:${PORT}`);
  console.log(`mode: ${mode() === 'live' ? 'LIVE (Fireworks + Nexus Auto)' : 'DEMO (offline sim)'} · model: ${c.model} · buyers: ${DEFAULT_BUYERS} · concurrency: ${c.concurrency}`);
});
