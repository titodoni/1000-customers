#!/usr/bin/env node
// 1000 Customers Before You Ship — zero-dependency Node server (local + self-host).
// Static UI + streaming endpoints. Keys only from env.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib/env.js';
import { makeBuyers, personaText, PRESETS } from './lib/buyers.js';
import { askBuyer, verdictLine, pool, hasKey, config } from './lib/llm.js';
import { aggregate, fallbackVerdict, shareText } from './lib/aggregate.js';
import { demoBuyer, demoRng } from './lib/demo.js';
import { fetchPitch } from './lib/fetchpitch.js';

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
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const mode = () => (process.env.DEMO === '1' || !hasKey() ? 'demo' : 'live');

function runParams(body) {
  const preset = PRESETS[body.preset] ? body.preset : 'global';
  const count = clampInt(body.buyers ?? DEFAULT_BUYERS, 10, 2000, DEFAULT_BUYERS);
  const seed = Number.isFinite(Number(body.seed)) && body.seed > 0 ? Math.floor(Number(body.seed)) : Date.now() % 2 ** 31;
  return { preset, count, seed };
}

// POST /api/chunk — one slice of the swarm, streamed as NDJSON (used by the browser).
async function handleChunk(req, res) {
  const body = await readJson(req);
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
  const chunkIndex = clampInt(body.chunkIndex, 0, 500, 0);
  const buyers = makeBuyers({ count, preset, seed }).slice(chunkIndex * chunkSize, chunkIndex * chunkSize + chunkSize);

  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  });
  const send = (obj) => res.write(JSON.stringify(obj) + '\n');
  const m = mode();
  send({ type: 'meta', mode: m, model: m === 'live' ? config().model : 'offline-sim', chunkIndex, chunkSize: buyers.length });

  try {
    if (m === 'demo') {
      const r = demoRng(seed + chunkIndex);
      for (const b of buyers) send({ type: 'buyer', ...demoBuyer(b, r) });
    } else {
      const signal = AbortSignal.any([reqAbortSignal(req), AbortSignal.timeout(5 * 60 * 1000)]);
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
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
    return;
  }
  const { preset, count, seed } = runParams(body);
  const url = String(body.url || '').trim();
  let pitch = String(body.pitch || '').trim().slice(0, 6000);

  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  });
  const send = (obj) => res.write(JSON.stringify(obj) + '\n');
  const closed = { value: false };
  req.on('close', () => { closed.value = true; });

  try {
    if (url) {
      send({ type: 'status', msg: `Fetching ${url} …` });
      try {
        const page = await fetchPitch(url);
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
    const buyers = makeBuyers({ count, preset, seed });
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
      const r = demoRng(seed);
      // paced so the counter visibly climbs (~12s for 1000) — good for the demo video
      await pool(buyers, Math.min(24, Math.max(6, Math.ceil(count / 40))), async (b) => {
        await new Promise((resolve) => setTimeout(resolve, 80 + Math.floor(r() * 380)));
        return demoBuyer(b, r);
      }, onDone);
    } else {
      const signal = AbortSignal.any([reqAbortSignal(req), AbortSignal.timeout(10 * 60 * 1000)]);
      await pool(
        buyers,
        config().concurrency,
        async (b) => ({
          ...(await askBuyer({ pitch, persona: personaText(b), signal })),
          segmentName: b.segmentName,
          countryName: b.countryName,
          flag: b.flag,
        }),
        onDone,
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

// POST /api/pitch — landing page URL → clean pitch text.
async function handlePitch(req, res) {
  const body = await readJson(req);
  try {
    const pitch = await fetchPitch(String(body.url || '').trim());
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ pitch }));
  } catch (e) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
}

// POST /api/verdict — aggregate stats → one verdict line.
async function handleVerdict(req, res) {
  const body = await readJson(req);
  const stats = body.stats;
  if (!stats || !stats.total) {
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

function reqAbortSignal(req) {
  const c = new AbortController();
  req.on('close', () => c.abort());
  return c.signal;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'POST' && u.pathname === '/api/run') return await handleRun(req, res);
    if (req.method === 'POST' && u.pathname === '/api/chunk') return await handleChunk(req, res);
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
        presets: Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label, blurb: p.blurb })),
      }));
      return;
    }
    if (req.method === 'GET') return await serveStatic(req, res, decodeURIComponent(u.pathname));
    res.writeHead(405).end();
  } catch (e) {
    if (!res.headersSent) {
      res.writeHead(400, { 'content-type': 'application/json' });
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
