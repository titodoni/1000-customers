// Cloudflare Worker entry: same app, chunked fan-out so each invocation stays under
// the Workers subrequest limit. Static UI served from the ASSETS binding.

import { makeBuyers, personaText, PRESETS } from '../lib/buyers.js';
import { aggregate, fallbackVerdict } from '../lib/aggregate.js';
import { buyerMessages, parseBuyerReply, verdictMessages } from '../lib/prompt.js';
import { demoBuyer, demoRng } from '../lib/demo.js';
import { fetchPitch } from '../lib/fetchpitch.js';

const DEFAULT_BUYERS = 1000;
const CHUNK_SIZE = 8; // Workers allows ~6 concurrent connections per host per invocation
const MAX_CHUNK_SIZE = 40;
const CONCURRENCY = 8;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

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
      if (!res.ok) throw new Error(`upstream ${res.status}`);
      const data = await res.json();
      return { content: data?.choices?.[0]?.message?.content ?? '', model: data?.model || model };
    } catch (e) {
      lastErr = e;
      if (signal?.aborted) throw e;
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

async function pool(items, limit, worker, onDone) {
  let next = 0;
  let active = 0;
  await new Promise((resolve) => {
    const launch = () => {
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

async function handleChunk(req, env) {
  const body = await req.json().catch(() => ({}));
  const preset = PRESETS[body.preset] ? body.preset : 'global';
  const count = clampInt(body.buyers ?? DEFAULT_BUYERS, 10, 2000, DEFAULT_BUYERS);
  const seed = Number.isFinite(Number(body.seed)) && body.seed > 0 ? Math.floor(Number(body.seed)) : Date.now() % 2 ** 31;
  const pitch = String(body.pitch || '').trim().slice(0, 4000);
  if (pitch.length < 20) return json({ error: 'pitch too short' }, 400);
  const chunkSize = clampInt(body.chunkSize, 1, MAX_CHUNK_SIZE, CHUNK_SIZE);
  const chunkIndex = clampInt(body.chunkIndex, 0, 500, 0);
  const buyerPitch = pitch.slice(0, 800);
  const buyers = makeBuyers({ count, preset, seed }).slice(chunkIndex * chunkSize, chunkIndex * chunkSize + chunkSize);
  const mode = modeOf(env);

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(enc.encode(JSON.stringify(obj) + '\n'));
      send({ type: 'meta', mode, model: mode === 'live' ? env.NEXUS_MODEL || 'auto' : 'offline-sim', chunkIndex, chunkSize: buyers.length });
      try {
        if (mode === 'demo') {
          const r = demoRng(seed + chunkIndex);
          for (const b of buyers) send({ type: 'buyer', ...demoBuyer(b, r) });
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
            const failed = [];
            await pool(
              pending,
              Math.min(CONCURRENCY, pending.length),
              runOne,
              (b, r, err) => {
                if (r) send({ type: 'buyer', i: b.i, ...r });
                else failed.push({ b, err });
              },
            );
            lastErrors = failed;
            pending = failed.map((f) => f.b);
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

async function handlePitch(req) {
  const body = await req.json().catch(() => ({}));
  try {
    const pitch = await fetchPitch(String(body.url || '').trim());
    return json({ pitch });
  } catch (e) {
    return json({ error: e.message }, 400);
  }
}

async function handleVerdict(req, env) {
  const body = await req.json().catch(() => ({}));
  const stats = body.stats;
  if (!stats || !stats.total) return json({ error: 'no stats' }, 400);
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
      if (url.pathname === '/api/health') {
        return json({
          ok: true,
          mode: modeOf(env),
          model: env.NEXUS_MODEL || 'auto',
          buyers: DEFAULT_BUYERS,
          concurrency: CONCURRENCY,
          chunkSize: CHUNK_SIZE,
          chunkParallel: 6,
          presets: Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label, blurb: p.blurb })),
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/chunk') return handleChunk(req, env);
      if (req.method === 'POST' && url.pathname === '/api/pitch') return handlePitch(req);
      if (req.method === 'POST' && url.pathname === '/api/verdict') return handleVerdict(req, env);
      if (req.method === 'POST' && url.pathname === '/api/run') {
        return json({ error: 'Use /api/chunk on the Workers deployment (subrequest limits).' }, 400);
      }
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: e?.message || 'bad request' }, 400);
    }
  },
};
