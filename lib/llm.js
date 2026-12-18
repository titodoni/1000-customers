// Node-side Fireworks client via Nexus Auto (OpenAI-compatible). Keys from env only.

import { buyerMessages, parseBuyerReply, verdictMessages } from './prompt.js';

export const config = () => ({
  apiKey: process.env.FIREWORKS_API_KEY || process.env.NEXUS_API_KEY || '',
  baseUrl: (process.env.FIREWORKS_BASE_URL || 'https://api.fireworks.ai/inference/v1').replace(/\/$/, ''),
  model: process.env.NEXUS_MODEL || 'auto',
  concurrency: clampInt(process.env.FIREWORKS_CONCURRENCY, 1, 256, 64),
  timeoutMs: clampInt(process.env.FIREWORKS_TIMEOUT_MS, 5000, 120000, 20000),
});

export const hasKey = () => Boolean(config().apiKey);

function clampInt(v, min, max, dflt) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

export async function chat({ messages, maxTokens = 160, temperature = 0.9, signal }) {
  const { apiKey, baseUrl, model, timeoutMs } = config();
  const url = `${baseUrl}/chat/completions`;
  const body = {
    model,
    messages,
    max_tokens: maxTokens,
    temperature,
    reasoning_effort: 'none', // keep open-weight flash models fast; routing is what we demo
  };
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    // signal may be undefined (e.g. verdict calls): AbortSignal.any would throw on it
    const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': '1000 Customers Before You Ship',
        },
        body: JSON.stringify(body),
        signal: sig,
      });
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after')) * 1000;
        lastErr = new Error(`upstream ${res.status}`);
        await sleep((retryAfter || 500 * 2 ** attempt) + Math.random() * 400, signal);
        continue;
      }
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        // auth/validation errors never fix themselves: fail fast, do not burn 5 attempts
        const err = new Error(`upstream ${res.status}: ${txt.slice(0, 200)}`);
        err.noRetry = true;
        throw err;
      }
      const json = await res.json();
      return { content: json?.choices?.[0]?.message?.content ?? '', model: json?.model || model };
    } catch (e) {
      if (signal?.aborted || e?.noRetry) throw e;
      lastErr = e;
      await sleep(500 * 2 ** attempt + Math.random() * 300, signal).catch(() => {});
    }
  }
  throw lastErr || new Error('upstream failed');
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
  });
}

// Process-wide limiter: chunked HTTP requests all share one in-flight budget so a
// browser fan-out cannot blow past the upstream rate limit.
const limiter = { active: 0, queue: [] };

function acquire(limit, signal) {
  if (signal?.aborted) return Promise.reject(new Error('aborted'));
  if (limiter.active < limit) {
    limiter.active++;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const wake = () => { limiter.active++; resolve(); };
    limiter.queue.push(wake);
    signal?.addEventListener('abort', () => {
      const i = limiter.queue.indexOf(wake);
      if (i >= 0) limiter.queue.splice(i, 1);
      reject(new Error('aborted'));
    }, { once: true });
  });
}

function release() {
  limiter.active = Math.max(0, limiter.active - 1);
  const next = limiter.queue.shift();
  if (next) next();
}

export async function askBuyer({ pitch, persona, signal }) {
  const { concurrency } = config();
  await acquire(concurrency, signal);
  try {
    const { content, model } = await chat({ messages: buyerMessages(pitch, persona), signal });
    const parsed = parseBuyerReply(content);
    if (!parsed) throw new Error('unparseable buyer response');
    return { ...parsed, model };
  } finally {
    release();
  }
}

export async function verdictLine({ stats, signal }) {
  const { content } = await chat({ messages: verdictMessages(stats), maxTokens: 120, temperature: 0.7, signal });
  return content.trim().replace(/^["“]|["”]$/g, '').slice(0, 160);
}

// Run async tasks with a fixed concurrency limit. onDone called per task in completion order.
// An optional `signal` stops launching new tasks once aborted; the rest resolve as failures.
export function pool(items, limit, worker, onDone, signal) {
  return new Promise((resolve, reject) => {
    let next = 0;
    let active = 0;
    let settled = false;
    const results = new Array(items.length);
    const finish = (item, idx, result) => {
      results[idx] = result;
      onDone?.(item, idx, result);
    };
    const settleIfDone = () => {
      if (next >= items.length && active === 0 && !settled) { settled = true; resolve(results); }
    };
    const launch = () => {
      if (settled) return;
      // aborted: drain everything not started yet as failures, let in-flight reject via signal
      if (signal?.aborted) {
        while (next < items.length) {
          const idx = next++;
          finish(items[idx], idx, { ok: false, error: 'aborted' });
        }
        settleIfDone();
        return;
      }
      while (active < limit && next < items.length) {
        const idx = next++;
        active++;
        worker(items[idx], idx)
          .then((r) => finish(items[idx], idx, { ok: true, value: r }))
          .catch((e) => finish(items[idx], idx, { ok: false, error: e?.message || String(e) }))
          .finally(() => {
            active--;
            settleIfDone();
            if (!settled) launch();
          });
      }
      settleIfDone();
    };
    launch();
  });
}
