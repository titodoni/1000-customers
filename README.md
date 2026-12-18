# 1000 Customers Before You Ship

Paste a landing page URL or product pitch. **1000 simulated buyers** from real segments and
countries react in parallel on Fireworks open-weight models (Nexus Auto). A demand map comes
out in about a minute — before you ship.

**Live:** https://1000-customers.tito81.workers.dev

Built for the **Fireworks Ultra-fast Buildathon**. Live mode uses 1000 chat completions
through `Nexus Auto` routing; only fast, cheap open-weight inference makes that sane.

![Swarm running live](docs/screenshots/swarm-live.png)
![Demand map](docs/screenshots/demand-map.png)

## What you get

One screen per state: set up, watch, read. No scrolling to find the answer.

**While it runs** — buyers answered so far, would-buy rate so far, median willingness to pay,
throughput, a live feed of reactions in the buyers' own words, and a running would-buy rate per
segment. A **Stop the run** button ends it early and reports on what already landed.

**The report**

- **Verdict line** written by the model from the aggregate stats
- **Five numbers**: would buy · median would pay · price sweet spot · would pay nothing · best
  segment — each with a plain-language subline, not just a label
- **Where demand is**: would-buy rate per group with the group's size and median willingness to
  pay, cut four ways (segments, countries, stated budget, age)
- **What blocks them**: every no grouped into six reasons, with the buyers' own quotes
- **What they would pay**: willingness-to-pay histogram with the sweet spot marked, plus the
  bottom quarter, median, top quarter and top decile
- **In their words**: sample reactions from buyers who said yes and from those who passed
- **Export CSV** of every buyer row (persona, reaction, objection, would pay, would sign up)
- **Share card** (1200×630 PNG, previewed in-app) and a copyable text summary with a re-run link
- **Compare variant**: run B on the exact same 1,000 personas (same seed + panel) and read the
  delta — would-sign-up, median pay, top objection, best segment

Every definition is on the setup screen, so the five numbers are readable before you run anything.
No accounts, no payments, no database. One run = one session.

**Any audience, not just tech.** No preset picker. By default one routed call reads the pitch,
infers the target audience, and builds a custom panel of 6–8 sub-segments of it — with roles,
local-currency budgets, buy propensity and objections, plus a country mix. A guitar app gets
guitar learners and music teachers; a Ramadan app gets Muslim families observing Ramadan with
IDR budgets. Or click **Suggest audiences** for 3–4 audience options grounded in the pitch, or
type your own in **Who judges it?** to override. The generated panel is validated, cached per
audience/pitch, and feeds the same persona generator, demand map, CSV and share card. Invalid
output, a timeout or an API error falls back to a neutral **general consumer** panel with a
small note; the run never fails. (The old tech presets still exist only as a hidden API/deep-link
fallback: `?preset=indonesia`.)

**Refine with AI.** Rough notes like "deterjen bubuk buat ibu-ibu, murah" become a precise
product pitch (name, audience, what it does, price if given) in one routed call — same
language, no invented facts, with undo. The pitch box guidance tells you what a good pitch
includes: who it is for, what it does, and the price.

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

## Deep link a run

The seed rebuilds the same 1,000 buyers, so a run can be reopened, argued about or screenshotted:

```
/?pitch=CollabDeck%3A%20a%20shared%20whiteboard%20for%20remote%20design%20teams&preset=global&seed=42
```

Add `&auto=1` to start the swarm on load. Add `&audience=housewives+in+Indonesia` to build a
custom panel instead of a preset.

## Sanity check

Against a local server:

```bash
curl -N -X POST localhost:8787/api/run -H 'content-type: application/json' \
  -d '{"pitch":"CollabDeck, shared whiteboard for remote design teams, $12/mo","preset":"indonesia","buyers":50}'

# custom audience panel (one call, cached per normalized audience text)
curl -N -X POST localhost:8787/api/run -H 'content-type: application/json' \
  -d '{"pitch":"Deterjen bubuk konsentrat untuk ibu rumah tangga, aman untuk baju bayi, Rp 12.000 per bungkus","audience":"housewives in Indonesia","buyers":50}'
```

## How it works

```
browser ──POST /api/pitch──▶ fetch landing page → clean pitch text
        ──POST /api/panel──▶ audience text → validated panel (one call, cached) or preset fallback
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

## Why Nexus Auto (jury brief: [docs/NEXUS_JURY.md](docs/NEXUS_JURY.md))

- Every model call goes through `model: "auto"` — 1,000 buyer reactions + 1 audience panel +
  1 verdict = **1,002 independent routing decisions per run**.
- The model that actually served each buyer is read from the API response and shown in the
  report and share text: `Models via Nexus Auto: deepseek-v4p1-flash ×712 · kimi-k2.7 ×288`.
  It is live evidence of routing, not a claim.
- Routing replaces a traditional single-model agent loop: stateless one-shot JSON calls,
  `reasoning_effort: none`, ~100 output tokens each, 64 in flight on a Node host, 8 per Worker
  invocation.
- Model diversity is the product: 1,000 opinions from a portfolio of open-weight models, not
  one model role-playing 1,000 people.
- Honest scope: the seed fixes the personas, not the answers; simulated panel, not market
  validation — said on setup, report meta, share text, CSV and card.

## Deploy

### Cloudflare Workers (live deployment)

```bash
npm install            # dev dependency: wrangler
npx wrangler login
npx wrangler secret put FIREWORKS_API_KEY   # paste the key
npm run deploy         # builds public/lib + wrangler deploy
```

`wrangler.jsonc` binds `public/` as static assets and runs `src/worker.js` for `/api/*`.
Workers Logs is left **off** on purpose (no log ingestion on the account); watch a run with
`npx wrangler tail` instead. The Worker uses no R2, D1, KV, Queues or Durable Objects, so the
only Cloudflare usage a run creates is ~26 Worker invocations, well inside the Free plan's
100,000/day (over that the plan caps, it does not bill).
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
server.js           zero-dep Node server: /api/run, /api/chunk, /api/panel, /api/pitch, /api/verdict
src/worker.js       Cloudflare Worker entry with the same API surface
lib/buyers.js       segments, countries, presets, deterministic persona generator
lib/panel.js        audience → generated panel: validation, cache, preset fallback
lib/prompt.js       buyer/panel/verdict prompts + strict reply parsing (shared everywhere)
lib/llm.js          Node Fireworks client, retries, process-wide concurrency limiter
lib/aggregate.js    demand map aggregation: rates, medians, percentiles, objection reasons,
                    sample quotes, share text (also runs in the browser)
lib/demo.js         offline demo swarm
lib/fetchpitch.js   landing page URL → clean pitch text (SSRF-guarded)
docs/NEXUS_JURY.md  jury brief: what Nexus Auto does here vs traditional agents
tests/              node --test: panel validation, persona generation, caching, fallback, security
public/             true-black UI, one screen per state (vanilla JS, no build step)
public/charts.js    small SVG chart helper (bars, ticks, labels) for the price histogram
public/card.js      canvas-rendered shareable result card
```

Run the tests with `npm test`.

## License

MIT
