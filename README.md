# 1000 Customers Before You Ship

Paste a landing page URL or product pitch. **1000 simulated buyers** from real segments and
countries react in parallel on Fireworks open-weight models (Nexus Auto). A demand map comes
out in under a minute — before you ship.

**Live:** https://1000-customers.tito81.workers.dev

Built for the **Fireworks Ultra-fast Buildathon**. Live mode uses 1000 chat completions
through `Nexus Auto` routing; only fast, cheap open-weight inference makes that sane.

![Swarm running live](docs/screenshots/swarm-live.png)
![Demand map](docs/screenshots/demand-map.png)

## What you get

- **Swarm counter** climbing live, buyer reactions streaming in with objections and
  willingness to pay
- **Demand map**: conversion estimate by segment and country
- **Top 3 objections** with real sample quotes
- **Price sweet spot** + willingness-to-pay curve
- **One verdict line** written by the model from the aggregate stats
- **Shareable result card** (1200×630 PNG) + copyable text summary

No accounts, no payments, no database. One run = one session.

## Run locally

Requires Node 20+. Zero runtime dependencies.

```bash
cp .env.example .env    # put your key in FIREWORKS_API_KEY
npm start               # → http://localhost:8787
```

Without a key the app runs in **offline demo mode** (deterministic simulated swarm) so the
UI is fully explorable — the badge in the header shows which mode you're in.

### Environment variables

| Var | Default | Purpose |
| --- | --- | --- |
| `FIREWORKS_API_KEY` | — | Fireworks API key (or `NEXUS_API_KEY`). Required for live mode. **Never hardcoded.** |
| `FIREWORKS_BASE_URL` | `https://api.fireworks.ai/inference/v1` | OpenAI-compatible endpoint |
| `NEXUS_MODEL` | `auto` | Nexus Auto router model id |
| `FIREWORKS_CONCURRENCY` | `64` | Parallel in-flight buyer calls (process-wide) |
| `FIREWORKS_TIMEOUT_MS` | `20000` | Per-call timeout (5 attempts, 429/5xx backoff) |
| `BUYERS` | `1000` | Swarm size (10–2000) |
| `CHUNK_PARALLEL` | `8` | Browser batch fan-out (Node host) |
| `PORT` | `8787` | HTTP port |
| `DEMO` | `0` | `1` forces offline demo mode even with a key |

## Sanity check

Against a local server:

```bash
curl -N -X POST localhost:8787/api/run -H 'content-type: application/json' \
  -d '{"pitch":"CollabDeck, shared whiteboard for remote design teams, $12/mo","preset":"indonesia","buyers":50}'
```

## How it works

```
browser ──POST /api/pitch──▶ fetch landing page → clean pitch text
        ──POST /api/chunk × N──▶ one batch of buyer calls per request
                                   ├─ seeded RNG → personas (segment, country, age,
                                   │               role, budget, skepticism)
                                   ├─ 1 chat completion per buyer (JSON-only reply)
                                   └─ NDJSON stream → browser as buyers land
        ── aggregate in the browser (lib/aggregate.js, shared with Node)
        ──POST /api/verdict──▶ 1 call → one verdict line
```

- Every buyer is **one fast open-weight call** (`reasoning_effort: none`, ~100 output
  tokens) — 1000 parallel calls only make sense on cheap fast inference.
- Replies are constrained to compact JSON (`reaction / objection / tag / wtp / buy`);
  tag enums make aggregation exact, quotes keep it human.
- Pitch text is treated as **data only** — the system prompt tells buyers to ignore any
  instructions embedded in the pitch.
- Same seed → same 1000 people, so results are reproducible and debatable.
- **Chunked fan-out:** the browser requests the swarm in batches (40 buyers per batch on a
  Node host, 8 on Cloudflare Workers where each invocation may hold ~6 connections per
  host). Failed buyers are retried up to 3 passes. Node hosts also share one process-wide
  concurrency limiter so browser fan-out cannot exceed the upstream rate limit.

Measured 15 Dec 2026, live Nexus Auto, 1000 buyers: **~55s wall clock, 0 failed calls**
on the Workers deployment; ~15–55s on a local Node host depending on upstream load.

## Deploy

### Cloudflare Workers (live deployment)

```bash
npm install            # dev dependency: wrangler
npx wrangler login
npx wrangler secret put FIREWORKS_API_KEY   # paste the key
npm run deploy         # builds public/lib + wrangler deploy
```

`wrangler.jsonc` binds `public/` as static assets and runs `src/worker.js` for `/api/*`.
No database, no KV, no queues. Free plan works: each batch is 8 subrequests, well under the
50-subrequest limit.

### Docker / any Node 20+ host

```bash
docker build -t 1000customers .
docker run -p 8787:8787 -e FIREWORKS_API_KEY=fw_... 1000customers
```

Set `FIREWORKS_API_KEY` in the host's env vars. Nothing else is needed — no build step,
no database, no migrations. `/api/run` (whole swarm in one stream) is Node-only.

## Repo layout

```
server.js           zero-dep Node server: /api/run, /api/chunk, /api/pitch, /api/verdict
src/worker.js       Cloudflare Worker entry with the same API surface
lib/buyers.js       segments, countries, presets, deterministic persona generator
lib/prompt.js       buyer/verdict prompts + strict reply parsing (shared everywhere)
lib/llm.js          Node Fireworks client, retries, process-wide concurrency limiter
lib/aggregate.js    demand map aggregation + share text (also runs in the browser)
lib/demo.js         offline demo swarm
lib/fetchpitch.js   landing page URL → clean pitch text
public/             dark, mobile-friendly UI (vanilla JS, no build step)
public/card.js      canvas-rendered shareable result card
```

## License

MIT
