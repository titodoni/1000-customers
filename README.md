# 1000 Customers Before You Ship

Paste a landing page URL or product pitch. **1000 simulated buyers** from real segments and
countries react in parallel on Fireworks open-weight models (Nexus Auto). A demand map comes
out in under a minute — before you ship.

Built for the **Fireworks Ultra-fast Buildathon**. Live demo mode uses 1000 parallel chat
completions through `Nexus Auto` routing; only fast, cheap open-weight inference makes that
sane.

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

Requires Node 20+. Zero npm dependencies.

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
| `FIREWORKS_CONCURRENCY` | `48` | Parallel in-flight buyer calls |
| `FIREWORKS_TIMEOUT_MS` | `20000` | Per-call timeout (3 attempts, 429/5xx retry) |
| `BUYERS` | `1000` | Swarm size (10–2000) |
| `PORT` | `8787` | HTTP port |
| `DEMO` | `0` | `1` forces offline demo mode even with a key |

## Demo script (60 seconds)

1. Open the app — header shows `LIVE — Fireworks`.
2. Paste a pitch (or a landing page URL) and pick a buyer mix: Global, US+EU tech,
   Emerging markets, Indonesia local, or Creators+freelancers.
3. Hit **Run the swarm** — counter climbs toward 1000, reactions stream with
   `BUY/PASS` pills and `$WTP`.
4. Watch the demand map appear: segment + country conversion bars, top 3 objections
   with quotes, price curve with sweet spot, and the one-line verdict.
5. **Download share card** → PNG. **Copy summary** → paste anywhere.

For a quick sanity check: `curl -N -X POST localhost:8787/api/run -H 'content-type: application/json' -d '{"pitch":"CollabDeck, shared whiteboard for remote design teams, $12/mo","preset":"indonesia","buyers":50}'`

## How it works

```
browser ──POST /api/run──▶ server
                            ├─ URL? fetch page → strip HTML → pitch text
                            ├─ seeded RNG → 1000 buyer personas (segment, country, age,
                            │               role, budget, skepticism — deterministic per seed)
                            ├─ worker pool (FIREWORKS_CONCURRENCY) → 1 chat completion
                            │               per buyer via Nexus Auto, JSON-only replies
                            ├─ NDJSON stream ──▶ browser (buyers stream in live)
                            ├─ aggregate: conversion by segment/country, objection tags,
                            │             WTP histogram + median
                            └─ 1 verdict call → one line
```

- Every buyer is **one fast open-weight call** (`reasoning_effort: none`, ~100 output
  tokens) — that's the point: 1000 parallel calls only make sense on cheap fast inference.
- Replies are constrained to compact JSON (`reaction / objection / tag / wtp / buy`);
  tag enums make aggregation exact, quotes keep it human.
- Pitch text is treated as **data only** — the system prompt instructs buyers to ignore
  any instructions embedded in the pitch.
- Same seed → same 1000 people, so results are reproducible and debatable.

## Deploy

Any Node 20+ host (Fly.io, Render, Railway, a VPS) or Docker:

```bash
docker build -t 1000customers .
docker run -p 8787:8787 -e FIREWORKS_API_KEY=fw_... 1000customers
```

Set `FIREWORKS_API_KEY` in the host's env vars. Nothing else is needed — no build step,
no database, no migrations.

## Repo layout

```
server.js           zero-dep HTTP server, NDJSON streaming run endpoint
lib/buyers.js       segments, countries, presets, deterministic persona generator
lib/llm.js          Fireworks client (env keys only), retry/timeout, worker pool
lib/aggregate.js    demand map aggregation + share text
lib/fetchpitch.js   landing page URL → clean pitch text
public/             dark, mobile-friendly UI (vanilla JS, no build step)
public/card.js      canvas-rendered shareable result card
```

## License

MIT
