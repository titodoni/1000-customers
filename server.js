#!/usr/bin/env node
// 1000 Customers Before You Ship — zero-dependency server.
// Static UI + NDJSON streaming simulation endpoint. Keys only from env.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib/env.js';
import { makeBuyers, personaText, SEGMENTS, PRESETS, rng } from './lib/buyers.js';
import { askBuyer, verdictLine, pool, hasKey, config } from './lib/llm.js';
import { aggregate, fallbackVerdict, shareText } from './lib/aggregate.js';
import { fetchPitch } from './lib/fetchpitch.js';

loadEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 8787;
const MAX_BODY = 1 << 20;
const DEFAULT_BUYERS = clampInt(process.env.BUYERS, 10, 2000, 1000);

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

async function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) {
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
      } catch (e) {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Offline demo simulation (used when no API key / DEMO=1): deterministic,
// plausible buyer reactions derived from persona + pitch heuristics.

const DEMO_POS = [
  'This would save me hours every week.',
  'Honestly, I would try this today.',
  'Finally something built for my workflow.',
  'This is the missing piece for my stack.',
  'Straight to bookmarks, testing tonight.',
  'Useful. Simple pitch, clear value.',
];
const DEMO_NEG = [
  'Looks like a nice-to-have, not a need.',
  'My current tools already do this.',
  'Interesting, but not for me right now.',
  'Feels early. Too rough to rely on.',
  'Skeptical until I see real proof.',
  'Nice idea, low priority for me.',
];
const DEMO_OBJECTIONS = {
  price: ['too expensive for my budget', 'price is steep for what it does', 'hard to justify the cost'],
  trust: ['never heard of the maker', 'worried about data handling', 'no reviews or proof yet'],
  complexity: ['setup looks like a pain', 'too many steps to get value', 'unclear how it actually works'],
  need: ['I do not have this problem', 'my problem is different', 'not painful enough to switch'],
  alternative: ['my current tool already covers this', 'free alternatives exist', 'already built my own workaround'],
  timing: ['will check back when it matures', 'too early for me to adopt', 'maybe next quarter'],
};

function demoBuyer(b, r) {
  const seg = SEGMENTS[b.segment] || SEGMENTS['indie-hacker'];
  const base = seg.buyBase;
  const skeptic = b.skepticism === 'high' ? 0.55 : b.skepticism === 'medium' ? 0.8 : 1.1;
  const price = b.priceSensitivity === 'high' ? 0.8 : b.priceSensitivity === 'medium' ? 1 : 1.15;
  const buy = r() < base * skeptic * price;
  const tag = buy && r() < 0.45 ? 'none' : pickAt(seg.objections, r);
  const band = { '$0-10': [1, 12], '$10-50': [8, 60], '$50-200': [25, 190], '$200+': [80, 400] }[b.budget] || [5, 50];
  const wtp = buy ? Math.round(band[0] + r() * (band[1] - band[0]) * price) : r() < 0.3 ? Math.round(1 + r() * 10) : 0;
  return {
    ...b,
    reaction: buy ? pickAt(DEMO_POS, r) : pickAt(DEMO_NEG, r),
    objection: tag === 'none' ? '' : pickAt(DEMO_OBJECTIONS[tag] || ['not for me'], r),
    tag,
    wtp: Math.min(500, wtp),
    buy,
    model: 'offline-sim',
  };
}

function pickAt(arr, r) {
  return arr[Math.floor(r() * arr.length) % arr.length];
}

// ---------------------------------------------------------------------------

async function handleRun(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
    return;
  }

  const preset = PRESETS[body.preset] ? body.preset : 'global';
  const count = clampInt(body.buyers ?? DEFAULT_BUYERS, 10, 2000, DEFAULT_BUYERS);
  const seed = Number.isFinite(Number(body.seed)) && body.seed > 0 ? Math.floor(Number(body.seed)) : (Date.now() % 2 ** 31);
  const url = String(body.url || '').trim();
  const pitchIn = String(body.pitch || '').trim().slice(0, 6000);

  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  });
  const send = (obj) => res.write(JSON.stringify(obj) + '\n');
  const closed = { value: false };
  req.on('close', () => { closed.value = true; });

  try {
    let pitch = pitchIn;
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

    const mode = process.env.DEMO === '1' || !hasKey() ? 'demo' : 'live';
    const buyers = makeBuyers({ count, preset, seed });
    send({ type: 'run', total: count, seed, preset, mode, model: mode === 'live' ? config().model : 'offline-sim' });

    const results = new Array(count);
    let done = 0;

    const onDone = (buyer, idx, r) => {
      done++;
      results[idx] = r;
      if (r.ok) send({ type: 'buyer', i: buyer.i, persona: { segmentName: buyer.segmentName, countryName: buyer.countryName, flag: buyer.flag, age: buyer.age }, ...r.value, done });
      else if (done % 50 === 0) send({ type: 'progress', done });
    };

    if (mode === 'demo') {
      const r = rng(seed ^ 0x9e3779b9);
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
    if (mode === 'live' && stats.total > 0) {
      try {
        const v = await verdictLine({ stats });
        if (v) verdict = v;
      } catch { /* keep fallback */ }
    }
    send({ type: 'verdict', verdict });
    send({ type: 'done', shareText: shareText({ pitch, stats, verdict, seed, mode }) });
  } catch (e) {
    if (!closed.value) send({ type: 'error', msg: e?.message || 'Run failed' });
  } finally {
    res.end();
  }
}

function reqAbortSignal(req) {
  const c = new AbortController();
  req.on('close', () => c.abort());
  return c.signal;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && u.pathname === '/api/run') return handleRun(req, res);
  if (req.method === 'GET' && u.pathname === '/api/health') {
    const c = config();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, mode: process.env.DEMO === '1' || !hasKey() ? 'demo' : 'live', model: c.model, buyers: DEFAULT_BUYERS, concurrency: c.concurrency }));
    return;
  }
  if (req.method === 'GET') return serveStatic(req, res, decodeURIComponent(u.pathname));
  res.writeHead(405).end();
});

server.listen(PORT, () => {
  const c = config();
  const mode = process.env.DEMO === '1' || !hasKey() ? 'DEMO (offline sim)' : 'LIVE (Fireworks + Nexus Auto)';
  console.log(`1000 Customers Before You Ship → http://localhost:${PORT}`);
  console.log(`mode: ${mode} · model: ${c.model} · buyers: ${DEFAULT_BUYERS} · concurrency: ${c.concurrency}`);
});
