# What Nexus Auto does in this app — jury brief

**App:** 1000 Customers Before You Ship
**Submission:** Fireworks Ultra-fast Buildathon
**One line:** Paste a pitch. 1,000 simulated buyers react in parallel through Nexus Auto routing, and a demand map comes out in about a minute.

---

## 1. Where Nexus Auto sits in the pipeline

- Every model call in the product goes through the Fireworks OpenAI-compatible endpoint with
  `model: "auto"` (Nexus Auto router). Nothing is pinned to a single model.

| Call | Count per 1000-buyer run | Shape | Routed? |
| --- | --- | --- | --- |
| Buyer reaction | 1,000 | system + persona + pitch → ~100-token minified JSON | yes, per call |
| Audience panel (auto from pitch, or typed audience) | 1 | pitch/audience → 6–8 sub-segments + country mix JSON (~2k tokens) | yes |
| Verdict line | 1 | aggregate stats → one 140-char sentence | yes |

A full run = **1,002 independent routing decisions**. Each response carries the model id that
actually served it (`choices[0]` response `model` field); the app keeps that id on every buyer,
tallies it, and shows the mix in the report and share text:

```
Models via Nexus Auto: deepseek-v4p1-flash ×712 · kimi-k2.7 ×288
```

That line is generated from the API responses — not a claim. It is proof of routing happening
live on the run the judge is looking at.

## 2. How the app uses the router — and why it needs it

- **Stateless, schema-constrained, one-shot calls.** Each buyer is one request: persona in,
  strict JSON out (`reaction`, `objection`, `tag` enum, `wtp`, `buy`). No chat history, no tools,
  no planner loop. `reasoning_effort: "none"` — a gut reaction does not need chain-of-thought.
- **Volume makes routing the difference between viable and absurd.** 1,000 calls in ~55 s on
  the Workers deployment (64 in-flight on a Node host, 8 per Worker invocation with chunked
  fan-out). Pinning 1,000 calls to a large reasoning model would be slow, expensive and
  monotonous. Auto routing picks fast, cheap open-weight models per call, which is what makes
  the product's unit economics and latency work.
- **Mixed workloads route differently.** A short buyer JSON, a larger panel-design JSON
  (max_tokens 2000) and a verdict sentence are different jobs on the same endpoint; the router
  is free to pick different models for each.
- **Model diversity is a product feature.** One model role-playing 1,000 people gives you one
  model's bias repeated 1,000 times. Routing buyers across a portfolio of open-weight models
  gives the panel more than one "voice" — and the report shows exactly which models answered.
- **Failures are handled around the router:** retries with `Retry-After`/exponential backoff on
  429/5xx, fail-fast on 4xx, process-wide concurrency limiter, strict JSON parsing with tag
  validation, and a schema-validated panel call that falls back to a neutral general-consumer
  panel if the model returns garbage or times out — a panel-generation failure never fails a run.
- **Determinism is scoped honestly:** the seed fixes *who* answers (1,000 personas: segment,
  country, age, role, budget, skepticism) and the offline demo answers. In live mode the answers
  come from the routed models, so the same seed reproduces the same panel of people, not the
  same words.

## 3. Nexus vs a traditional agent stack

A "traditional agent" here means a single pinned model in a reasoning/tool loop (planner →
tool calls → memory → final answer), usually one conversation at a time.

| | Traditional agent (single model, tool loop) | This app (Nexus Auto routing) |
| --- | --- | --- |
| Topology | 1 agent, sequential steps, tools + memory | 1,000 stateless one-shot calls in parallel |
| Model choice | pinned per app (one model for every job) | routed per request (`model: "auto"`), actual model recorded per call |
| Per-call work | multi-step reasoning, tool round-trips, long context | single JSON completion, `reasoning_effort: none`, ~100 output tokens |
| Latency for "1,000 opinions" | serial: minutes to hours, or 1,000× cost of a big model | ~55 s wall clock for 1,000 routed calls |
| Diversity | one model's bias ×1,000 | model mix visible per run (e.g. 2–3 open-weight models) |
| Failure model | agent loop retries; one bad step can derail the task | per-buyer isolation: retries/backoff, failed calls counted, panel fallback to presets |
| Orchestration code | framework (planner/tool/memory runtime) | router-as-orchestrator; zero-dependency Node, ~100 lines of LLM client |
| Output contract | free text (hard to aggregate) | strict JSON + tag enum → exact aggregation, human quotes preserved |
| Determinism | conversation-dependent | seed fixes personas; demo mode is bit-for-bit deterministic |

The insight: this product does not need an "agent" that thinks harder — it needs **1,000 cheap,
fast, independent opinions and a way to aggregate them**. Nexus Auto turns one endpoint into a
heterogeneous model pool, so the swarm is a portfolio of models instead of one model wearing
1,000 hats.

## 4. What a judge can verify in 60 seconds

1. Run any pitch in live mode; open the report meta — it names the routed models and their counts.
2. Run again — the mix can change (router decides per call); the persona seed stays reproducible.
3. Share card and copied summary carry the same model-mix line and "Simulated panel, not real
   customers".
4. Self-host: `FIREWORKS_API_KEY=... npm start`; the only env var needed is the key. Zero runtime
   dependencies, no framework, no database.
5. Offline demo mode (no key) runs the same UI with deterministic simulated answers, so the
   frontend is reviewable without credentials.

## 5. Honest limits (say these before a judge asks)

- Simulated reactions are brainstorming input, not market validation — the UI says so on the
  setup screen, report meta, share text, CSV and card.
- Willingness to pay is asked in USD/month; custom-audience stated budgets are local currency
  (footnoted in the report).
- Live answers are nondeterministic (temperature 0.9); the seed fixes personas, not replies.
- Panel cache is per-process (Node) / per-isolate (Worker); repeat runs on the same Node host
  reuse the generated panel and pay one call.
