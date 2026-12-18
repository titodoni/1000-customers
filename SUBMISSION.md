# Submission copy — 1000 Customers Before You Ship

Fireworks Ultra-fast Buildathon. Deadline Mon 21 Dec 2026 14:59 WIB.
Paste these into `~/project` submit form.

---

## 01 · PROJECT.NAME

```
1000 Customers Before You Ship
```

---

## 02 · PROJECT.README (project description)

```
Paste a landing page URL or a product pitch. 1000 simulated buyers — real segments,
real countries, seeded personas — react in parallel on Fireworks open-weight models
through Nexus Auto. A demand map comes out in under a minute, before you ship.

Founders and indie builders ship blind. Surveys are slow and biased; ads cost money
to learn nobody wants it. This gives a demand read before code.

WHAT IT DOES
- Input: pitch text or landing page URL (fetched and cleaned), plus buyer-mix presets:
  Global mix, US+EU tech, Emerging markets, Indonesia local, Creators+freelancers.
- Refine with AI: rough notes ("deterjen bubuk buat ibu-ibu, murah") → one routed call →
  precise pitch (name, who it is for, what it does, price if given; same language; no
  invented facts) with undo.
- Default panel: Auto — from your pitch. One routed call infers the target audience from
  the pitch and builds a 6-8 sub-segment panel with local currency/geography (a guitar app
  gets guitar learners and music teachers; a Ramadan app gets Muslim families with IDR).
  No preset picker in the UI; failures/demo fall back to a neutral general-consumer panel.
- Suggest audiences: one routed call proposes 3-4 audience panels grounded in the pitch
  (geography + currency); user picks one or types their own in "Who judges it?".
- Optional "Who judges it?" field: one model call builds a custom panel of 6-8
  sub-segments of any audience (e.g. "housewives in Indonesia", budgets in IDR) with
  a country mix; validated against the segment schema, cached per audience, falls back
  to the preset panel with a note on failure.
- Compare variant: snapshot run A, edit one thing (price, headline, offer), run B on the
  exact same 1,000 personas (same seed + panel); report shows the delta strip — would
  sign up, median pay, top objection, best segment.
- 1000 parallel buyer agents: one fast open-weight chat completion per buyer, JSON-only
  (reaction, objection, objection tag, willingness to pay, buy/pass). Personas are
  deterministic from a run seed: segment, country, age, role, budget, skepticism.
- Fireworks + Nexus Auto routing is the core: every call uses `model: "auto"` — 1,000 buyer
  calls + 1 audience panel call + 1 verdict call = 1,002 routing decisions per run. The model
  id returned by the API is tallied and shown in the report and share text
  (see docs/NEXUS_JURY.md for the jury brief: Nexus vs traditional agents).
- Live streaming UI: swarm counter climbs, buyer reactions stream in with Would sign up /
  Passed pills and USD/mo, would-sign-up and median-would-pay chips update as the swarm lands.
- Demand map: conversion estimate by segment and country, top 3 objections with real
  sample quotes, willingness-to-pay curve and price sweet spot, one model-written
  verdict line.
- Shareable 1200x630 PNG result card + copyable summary. Dark, mobile-friendly.
- No accounts, no payments, no database.

MEASURED
- 1000 live buyer calls in ~55s on the Cloudflare Workers deployment, zero failed calls
  (tested 15 Dec). Local Node host: 15-55s depending on upstream load.
- Same seed reproduces the same 1000 buyers, so results are debatable, not magic.

LIVE
https://1000-customers.tito81.workers.dev

STACK
Node 24 (zero runtime dependencies), Cloudflare Workers deployment (chunked fan-out, 8
buyer calls per invocation), vanilla HTML/CSS/JS frontend, NDJSON streaming over POST,
Fireworks OpenAI-compatible API with the Nexus Auto router, Canvas 2D share card, Dockerfile
for self-host. Runs in offline demo mode without a key so judges can review the UI
immediately.

RUN IT
  cp .env.example .env      # set FIREWORKS_API_KEY
  npm start                 # http://localhost:8787
No build step, no database, no migrations.

REPO
https://github.com/titodoni/1000-customers
```

---

## 03 · PROJECT.STACK (other stack, anything else you used)

```
- Node.js 24, zero runtime dependencies (no framework, no bundler)
- Cloudflare Workers + static assets (chunked fan-out, 8 buyer calls per invocation,
  browser-side aggregation, retry passes)
- Vanilla HTML/CSS/JS frontend; NDJSON stream over fetch POST for live reactions
- Fireworks OpenAI-compatible inference API, Nexus Auto router (model `auto`,
  reasoning_effort: none), 64 in-flight calls per Node host
- Canvas 2D for the downloadable share card
- Docker (node:24-alpine) for self-host
- Built in OpenCode with Nexus Auto as the coding model
```

---

## 04 · TEAM.ROSTER

Already pulled: Tito Doni · gitarkopong@gmail.com (LEAD). Nothing to add.

---

## 05 · GIT.REMOTE

```
https://github.com/titodoni/1000-customers
```

(Only valid after the push below.)

---

## 06 · PRE-EXISTING CODE (disclosure)

```
We started with an empty directory — no template, no fork, no boilerplate, no starter
repo. Every file in the repository was written during the hackathon: the zero-dependency
Node server, the persona generator, the Fireworks client and worker pool, the aggregation
layer, the streaming UI and the canvas share card.

The only pre-existing pieces are standard platform APIs (Node's http/fetch, browser
fetch/Canvas) and the Fireworks inference API itself. We also wrote an offline demo
fallback during the event so the UI is fully reviewable without an API key.

Everything is in the initial commit: <repo-url>/commits
```

---

## Push the repo (needed before Save project)

```bash
cd /home/tito/nexus2
gh repo create 1000-customers --public --source=. --remote=origin --push
```

Then confirm the remote check goes green in the form.

---

## Demo video — 60s shot list (record after push)

1. `0:00` App open, header shows **● Live inference · Nexus Auto**. Say the one line:
   "Paste a pitch, 1000 buyers react in parallel, demand map in about a minute."
2. `0:08` Paste pitch (or landing URL), pick **Indonesia local** (or type an audience in
   **Who is this for?**), hit **Run the swarm**.
3. `0:12` Counter climbing, reactions streaming: read one Would sign up and one Passed aloud.
4. `0:35` Results land: verdict line, segment bars, country bars; open "Nexus Auto routing
   details" — the model mix that answered this run.
5. `0:48` Objections + price curve + sweet spot. (Optional if time: **Compare variant** →
   change price → same 1,000 personas, delta strip.)
6. `0:55` **Share card** → preview → Download PNG. End line: "No accounts, no database.
   Just demand, before you ship."

Record 1280×720+, keep the URL bar visible. Redact the API key from any terminal shot.

---

## Pre-flight checklist

- [x] `.env` / `.dev.vars` gitignored (key never committed)
- [x] `npm start` works from a clean clone with only `FIREWORKS_API_KEY` set
- [x] Demo fallback works with no key (judges may not have one)
- [x] Live run under 60s with 1000 buyers (Workers deployment)
- [x] Deployed: https://1000-customers.tito81.workers.dev
- [x] Public repo pushed: https://github.com/titodoni/1000-customers
- [ ] Demo video uploaded
- [ ] Redacted Nexus screenshot ready (no key, no email in frame)

## Redeploy

```bash
cd /home/tito/nexus2
npm run deploy     # build public/lib + wrangler deploy
```
