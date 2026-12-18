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
Paste a product pitch or a landing page. 1,000 simulated buyers — a panel built from your
pitch, or for any audience you name — react in parallel on Fireworks open-weight models
through Nexus Auto routing. A demand read comes out in about a minute, before you ship.

Founders and indie builders ship blind. Surveys are slow and biased; ads cost money to
learn nobody wants it. This gives a demand read before code — and tells you what blocks
the rest.

WHAT IT DOES
- Input: pitch text or landing page URL (fetched and cleaned). Rough notes are fine:
  Refine with AI turns them into a precise pitch (name, who it is for, what it does, price
  if given; same language; no invented facts; undo).
- Default panel — Auto from your pitch: one routed call infers the target audience from the
  pitch and builds a panel of 6-8 sub-segments of it, with roles, local-currency budgets,
  buy propensity, objections and a country mix. A guitar app gets guitar learners and music
  teachers; a Ramadan app gets Muslim families in Indonesia with IDR budgets. Validated
  against the segment schema, cached per audience/pitch. No preset picker: on failure or in
  offline demo it falls back to a neutral general-consumer panel with a small note — a run
  never fails because panel generation failed.
- Who judges it? (optional): type any audience (e.g. "housewives in Indonesia") to override,
  or click Suggest audiences — one routed call proposes 3-4 audience panels grounded in the
  pitch (geography + currency).
- 1,000 buyer agents: one fast open-weight chat completion per buyer, JSON-only (reaction,
  objection, objection tag, willingness to pay, would sign up). Personas are deterministic
  from a run seed: segment, country, age, role, budget, skepticism.
- Fireworks + Nexus Auto routing is the core: every call uses model "auto" — 1,000 buyer
  calls + 1 panel call + 1 verdict call = 1,002 routing decisions per run. The model id
  returned by the API is tallied and shown in the report and share text (see
  docs/NEXUS_JURY.md for the jury brief: Nexus vs traditional agents).
- Live streaming UI: swarm counter climbs, buyer reactions stream in with Would sign up /
  Passed pills and USD/mo, would-sign-up and median-would-pay chips update as the swarm lands.
- Demand map: would-sign-up rate by segment, country, stated budget and age; top objections
  from buyers who passed, with their own quotes; willingness-to-pay curve and price sweet
  spot; one model-written verdict line. Open "Nexus Auto routing details" to see the model
  mix that answered this run.
- Compare variant: snapshot run A, change one thing (price, headline, offer), run B on the
  exact same 1,000 personas (same seed + panel); the report shows a delta strip — would sign
  up, median pay, top objection, best segment.
- Share: 1200x630 PNG share card (previewed in-app), copyable summary with a re-run link,
  CSV of every buyer row. Dark, mobile-friendly.
- No accounts, no payments, no database.

HONEST SCOPE
- A simulated panel, not market validation — stated on setup, report meta, share text, CSV
  and card.
- The seed fixes the personas, not the answers (live answers come from routed models).
- Willingness to pay is asked in USD/month; custom-audience stated budgets are local
  currency (footnoted in the report).

MEASURED
- 1,000 live buyer calls in ~25-55s (local Node host / Cloudflare Workers); custom panel and
  verdict add one routed call each. 46 unit tests (npm test) cover panel validation, persona
  generation, caching, fallback, demo determinism and security guards.
- Same seed + same panel reproduces the same 1,000 personas, so variant A/B runs are comparable.

LIVE
https://1000-customers.tito81.workers.dev

STACK
Node 24 (zero runtime dependencies), Cloudflare Workers deployment (chunked fan-out, 8
buyer calls per invocation), vanilla HTML/CSS/JS frontend, NDJSON streaming over POST,
Fireworks OpenAI-compatible API with the Nexus Auto router, Canvas 2D share card, Dockerfile
for self-host. Runs in offline demo mode without a key so judges can review the UI
immediately (neutral general-consumer panel, deterministic simulated reactions).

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
- One routed call each for: auto audience panel from pitch, audience suggestions, pitch
  refinement, verdict line — all cached (panels per audience/pitch, suggestions per pitch)
- Hardened endpoints: SSRF-guarded landing-page fetch (private IP/DNS/redirect checks),
  same-origin check, per-IP rate limits, 1MB body caps, schema-validated LLM JSON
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

## Demo pitches (paste-ready)

**Flagship — Ramadan tracker (Auto panel + IDR):**
```
IbadahKu: aplikasi pelacak salat dan puasa Ramadan untuk keluarga Muslim. Checklist harian,
mode anak-anak, dan pengingat lembut. Rp 25.000 sekali bayar, berbagi keluarga termasuk.
```
Leave "Who judges it?" empty → panel inferred: Muslim parents/families in Indonesia, IDR budgets.

**Detergent — consumer FMCG (Auto panel + IDR):**
```
BersihWangi: deterjen bubuk konsentrat untuk ibu rumah tangga. Satu bungkus cukup 40 kali
cuci, aman untuk baju bayi, harum tahan 3 hari. Rp 12.000 per bungkus, tersedia di warung
dan minimarket.
```

**Guitar practice — hobby (Auto panel + USD):**
```
ChordLoop: a 10-minute daily guitar practice app for hobbyists and music teachers. Follows
your skill level, listens through the mic to check chords, and gives students weekly
progress sheets. $6/mo, family plan $9/mo.
```

**Cafe POS — B2B SMB (Auto panel + BRL):**
```
MesaFácil: caixa e cardápio digital para cafeterias pequenas. Substitui o caderno de
pedidos, aceita Pix e cartão, e mostra quais lanches vendem mais por dia. R$ 79 por mês
por loja, teste grátis de 14 dias.
```

**Rough note → Refine with AI demo:**
```
deterjen bubuk buat ibu-ibu, murah, aman buat bayi, Rp 12rb
```

---

## Demo video — 60s shot list

1. `0:00` App open, header shows **● Live inference · Nexus Auto**. Say the one line:
   "Paste a pitch, 1000 buyers react in parallel, demand map in about a minute."
2. `0:08` Paste the Ramadan or detergent pitch (or a rough note → click **Refine with AI**).
   Leave **Who judges it?** empty, hit **Run the swarm**.
3. `0:12` "Building a panel from your pitch…" → "Panel ready: N sub-segments of …" → counter
   climbs, reactions stream: read one Would sign up and one Passed aloud.
4. `0:35` Results land: verdict line, KPI strip, segment bars, country bars; open "Nexus Auto
   routing details" — the model mix that answered this run.
5. `0:48` Objections + price curve + sweet spot. Optional if time: **Compare variant** →
   change the price → same 1,000 personas → delta strip.
6. `0:55` **Share card** → preview → Download PNG. End line: "No accounts, no database.
   Just demand, before you ship."

Record 1280×720+, keep the URL bar visible. Redact the API key from any terminal shot.

---

## Pre-flight checklist

- [x] `.env` / `.dev.vars` gitignored (key never committed)
- [x] `npm start` works from a clean clone with only `FIREWORKS_API_KEY` set
- [x] Demo fallback works with no key (judges may not have one)
- [x] Live 1000-buyer run verified end to end (Auto panel from pitch, IDR budgets, model verdict)
- [x] 46 unit tests green (`npm test`)
- [x] Deployed: https://1000-customers.tito81.workers.dev
- [x] Public repo pushed: https://github.com/titodoni/1000-customers
- [ ] Demo video uploaded
- [ ] Redacted Nexus screenshot ready (no key, no email in frame)

## Redeploy

```bash
cd /home/tito/nexus2
npm run deploy     # build public/lib + wrangler deploy
```
