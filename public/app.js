'use strict';
// App logic: form, chunked swarm fan-out, live feed, demand map render.

import { aggregate, fallbackVerdict } from '/lib/aggregate.js';

const $ = (id) => document.getElementById(id);
const FALLBACK_PRESETS = {
  global: 'Global mix',
  'us-eu': 'US + Europe tech',
  emerging: 'Emerging markets',
  indonesia: 'Indonesia local',
  creators: 'Creators + freelancers',
};

const state = {
  running: false,
  results: null,
  seed: null,
  mode: 'demo',
  shareText: '',
  verdict: '',
  chunkSize: 40,
  chunkParallel: 4,
  total: 1000,
};

// --- boot -----------------------------------------------------------------
const presetSel = $('preset');
function fillPresets(presets) {
  presetSel.innerHTML = '';
  for (const p of presets) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.label;
    presetSel.appendChild(o);
  }
}
fillPresets(Object.entries(FALLBACK_PRESETS).map(([id, label]) => ({ id, label })));

fetch('/api/health')
  .then((r) => r.json())
  .then((h) => {
    const b = $('modeBadge');
    if (h.mode === 'live') b.textContent = '● LIVE — Fireworks';
    else { b.textContent = '● DEMO MODE (no API key)'; b.classList.add('demo'); }
    if (Array.isArray(h.presets) && h.presets.length) fillPresets(h.presets);
    if (h.chunkSize) state.chunkSize = h.chunkSize;
    if (h.chunkParallel) state.chunkParallel = h.chunkParallel;
    if (h.buyers) state.total = h.buyers;
    $('buyersHint').textContent = `${state.total.toLocaleString()} simulated buyers`;
  })
  .catch(() => {});

// tabs
let tab = 'pitch';
for (const t of document.querySelectorAll('.tab')) {
  t.addEventListener('click', () => {
    tab = t.dataset.tab;
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    $('tabPitch').hidden = tab !== 'pitch';
    $('tabUrl').hidden = tab !== 'url';
  });
}

$('startBtn').addEventListener('click', start);
$('pitch').addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') start();
});
$('againBtn').addEventListener('click', () => {
  $('resultCard').hidden = true;
  $('inputCard').hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
$('copyBtn').addEventListener('click', async () => {
  if (!state.shareText) return;
  await navigator.clipboard.writeText(state.shareText);
  toast('Summary copied');
});
$('cardBtn').addEventListener('click', () => {
  if (state.results) renderCard(state.results, state.shareText, state.mode);
});

// --- run ------------------------------------------------------------------
async function start() {
  if (state.running) return;
  const urlMode = tab === 'url';
  const url = urlMode ? $('url').value.trim() : '';
  let pitch = urlMode ? '' : $('pitch').value.trim();
  if (!pitch && !url) { toast('Paste a pitch or a URL first'); return; }

  state.running = true;
  $('startBtn').disabled = true;
  $('inputCard').hidden = true;
  $('resultCard').hidden = true;
  $('runCard').hidden = false;
  $('feed').innerHTML = '';
  $('counter').textContent = '0';
  $('bar').style.width = '0%';
  $('chipConv').textContent = '–';
  $('chipWtp').textContent = '–';
  $('chipRate').textContent = '–';
  $('runStatus').textContent = 'Waking the swarm…';
  state.results = null;
  state.verdict = '';
  state.shareText = '';
  window.scrollTo({ top: 0 });

  const total = state.total;
  const chunkSize = state.chunkSize;
  const seed = Math.floor(Math.random() * 2 ** 31);
  state.seed = seed;
  const preset = presetSel.value;

  const feed = $('feed');
  const started = performance.now();
  const queue = [];
  const results = new Array(total);
  let done = 0, buys = 0, failed = 0;
  const wtps = [];
  let drained = 0;
  let mode = 'demo';

  // paced drain so the counter visibly climbs even when chunks land instantly
  const drain = setInterval(() => {
    for (let k = 0; k < 8 && queue.length; k++) {
      const ev = queue.shift();
      drained++;
      if (ev.buy) buys++;
      if (typeof ev.wtp === 'number') wtps.push(ev.wtp);
      addItem(feed, ev);
      if (drained % 10 === 0 || drained === total) {
        $('bar').style.width = `${(drained / total) * 100}%`;
        $('chipConv').textContent = drained ? `${Math.round((buys / drained) * 100)}%` : '–';
        const med = median(wtps.filter((w) => w > 0));
        $('chipWtp').textContent = med ? `$${med}` : '–';
        const secs = Math.max(0.5, (performance.now() - started) / 1000);
        $('chipRate').textContent = `${Math.round(drained / secs)}/s`;
      }
    }
    $('counter').textContent = drained.toLocaleString();
  }, 40);

  try {
    if (urlMode) {
      $('runStatus').textContent = 'Fetching landing page…';
      const r = await fetch('/api/pitch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'could not fetch that URL');
      pitch = j.pitch;
    }
    if (!pitch || pitch.length < 20) throw new Error('Pitch is too short to judge.');

    const chunks = Math.ceil(total / chunkSize);
    $('runStatus').textContent = `Interviewing ${total} buyers in ${chunks} parallel batches…`;

    const runChunk = async (chunkIndex) => {
      const res = await fetch('/api/chunk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pitch, preset, seed, buyers: total, chunkIndex, chunkSize }),
      });
      if (!res.ok || !res.body) throw new Error(`batch ${chunkIndex} failed (${res.status})`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done: rdDone } = await reader.read();
        if (rdDone) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let ev;
          try { ev = JSON.parse(line); } catch { continue; }
          if (ev.type === 'meta') {
            mode = ev.mode;
            if (ev.mode === 'live') $('runStatus').textContent = `${ev.model} is interviewing ${total} buyers in parallel…`;
          } else if (ev.type === 'buyer') {
            results[ev.i] = { ok: true, value: ev };
            done++;
            queue.push(ev);
          } else if (ev.type === 'fail') {
            failed++;
            done++;
          } else if (ev.type === 'error') {
            throw new Error(ev.msg || 'batch failed');
          }
        }
      }
    };

    // bounded scheduler: keep `chunkParallel` batches in flight, not all of them
    const outcomes = [];
    let nextChunk = 0;
    await Promise.all(
      Array.from({ length: Math.min(state.chunkParallel, chunks) }, async () => {
        while (nextChunk < chunks) {
          const i = nextChunk++;
          try {
            await runChunk(i);
            outcomes.push({ status: 'fulfilled' });
          } catch (e) {
            outcomes.push({ status: 'rejected', reason: e });
          }
        }
      }),
    );
    for (const o of outcomes) if (o.status === 'rejected') failed = Math.min(total, failed + Math.ceil(total / chunks));

    // wait for the feed to drain
    await new Promise((resolve) => {
      const t = setInterval(() => {
        if (!queue.length && drained >= done - failed) { clearInterval(t); resolve(); }
      }, 60);
    });
    clearInterval(drain);
    $('bar').style.width = '100%';
    $('counter').textContent = Math.max(0, done - failed).toLocaleString();
    $('chipConv').textContent = `${Math.round((buys / Math.max(1, drained)) * 100)}%`;

    const stats = aggregate(results);
    state.mode = mode;
    state.results = stats;
    if (!stats.total) throw new Error('No buyer answered. Check the API key / model.');

    $('runStatus').textContent = 'Writing the verdict…';
    try {
      const vr = await fetch('/api/verdict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stats }),
      });
      const vj = await vr.json();
      state.verdict = vj.verdict || fallbackVerdict(stats);
    } catch {
      state.verdict = fallbackVerdict(stats);
    }

    state.shareText = shareText({ pitch, stats, verdict: state.verdict, seed, mode });
    finish();
  } catch (e) {
    toast(e.message || 'Run failed');
    $('runStatus').textContent = `✗ ${e.message || 'Run failed'}`;
    $('inputCard').hidden = false;
  } finally {
    clearInterval(drain);
    state.running = false;
    $('startBtn').disabled = false;
  }
}

function finish() {
  $('runCard').hidden = true;
  renderResults(state.results, state.verdict);
  $('resultCard').hidden = false;
}

// --- feed -----------------------------------------------------------------
function addItem(feed, ev) {
  const el = document.createElement('div');
  el.className = 'fitem';
  el.innerHTML = `
    <span class="who">${esc(ev.flag || '🌐')} ${esc(ev.segmentName || 'Buyer')} · ${ev.age ?? ''}</span>
    <span class="txt">${esc(ev.reaction)}</span>
    ${ev.wtp > 0 ? `<span class="pill wtp">$${ev.wtp}/mo</span>` : ''}
    <span class="pill ${ev.buy ? 'buy' : 'pass'}">${ev.buy ? 'BUY' : 'PASS'}</span>`;
  feed.prepend(el);
  while (feed.children.length > 60) feed.lastChild.remove();
}

// --- results --------------------------------------------------------------
function renderResults(s, verdict) {
  $('verdict').textContent = verdict || '—';
  $('verdictMeta').innerHTML =
    `<b>${s.total}</b> buyers responded · <b>${s.conversionPct}%</b> would buy · median WTP <b>$${s.price.median || 0}/mo</b>` +
    (s.failed ? ` · <b>${s.failed}</b> calls failed` : '');

  const maxPct = Math.max(10, ...s.bySegment.map((r) => r.pct), ...s.byCountry.map((r) => r.pct));
  $('segRows').replaceChildren(...s.bySegment.map(barRow(maxPct, (r) => `${r.label}`)));
  $('countryRows').replaceChildren(...s.byCountry.map(barRow(maxPct, (r) => `${r.flag} ${r.label}`)));

  $('objections');
  $('objections').replaceChildren(...(s.objections.length
    ? s.objections.map((o) => {
        const el = document.createElement('div');
        el.className = 'obj';
        el.innerHTML = `
          <div class="otop"><span class="otag">${esc(cap(o.tag))}</span><span class="ocount">${o.count} buyers · ${o.share}%</span></div>
          ${[...new Set(o.quotes || [])].slice(0, 2).map((q) => `<p class="oq">${esc(q)}</p>`).join('')}`;
        return el;
      })
    : [Object.assign(document.createElement('p'), { className: 'hint', textContent: 'No dominant objections surfaced.' })]));

  const maxBar = Math.max(1, ...s.price.bars.map((b) => b.count));
  $('priceBars').replaceChildren(...s.price.bars.map((b) => {
    const col = document.createElement('div');
    col.className = 'pcol';
    const h = Math.max(3, Math.round((b.count / maxBar) * 100));
    col.innerHTML = `<span class="pv">${b.count}</span><i style="height:${h}%"></i><span class="pl">${esc(b.label)}</span>`;
    return col;
  }));
  $('sweetSpot').innerHTML =
    `Price sweet spot: <b>$${s.price.sweetSpot}/mo</b> — ${s.price.payingShare}% of buyers would pay anything at all.`;

  $('seedOut').textContent = `run seed ${state.seed}${state.mode === 'demo' ? ' · demo mode' : ''}`;
}

function barRow(maxPct, labeler) {
  return (r) => {
    const el = document.createElement('div');
    el.className = 'brow';
    el.innerHTML = `
      <span class="bl">${esc(labeler(r))}</span>
      <span class="bar"><i style="width:${Math.max(2, (r.pct / maxPct) * 100)}%"></i></span>
      <span class="bp">${r.pct}%<small>${r.n}</small></span>`;
    return el;
  };
}

// --- utils ----------------------------------------------------------------
function esc(s) { const d = document.createElement('span'); d.textContent = String(s ?? ''); return d.innerHTML; }
function cap(s) { return String(s).charAt(0).toUpperCase() + String(s).slice(1); }
function median(a) { if (!a.length) return 0; const t = [...a].sort((x, y) => x - y); const m = Math.floor(t.length / 2); return t.length % 2 ? t[m] : Math.round((t[m - 1] + t[m]) / 2); }
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

// share text mirrors lib/aggregate.js shareText (client copy, no server round-trip)
function shareText({ pitch, stats, verdict, seed, mode }) {
  const first = (pitch || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  const obj = stats.objections.map((o) => o.tag).join(', ') || 'none';
  return [
    '1000 Customers Before You Ship — demand read in under a minute',
    `Pitch: ${first}${(pitch || '').length > 90 ? '…' : ''}`,
    `Verdict: ${verdict}`,
    `Conversion: ${stats.conversionPct}% would buy · Price sweet spot: $${stats.price.sweetSpot}/mo · Top objections: ${obj}`,
    `Run seed ${seed}${mode === 'demo' ? ' (offline demo mode)' : ''} · Powered by Nexus Auto on Fireworks`,
  ].join('\n');
}
