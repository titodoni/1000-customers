'use strict';
// App logic: form, NDJSON stream consumption, live feed, demand map render.

const $ = (id) => document.getElementById(id);
const PRESETS = {
  global: 'Global mix',
  'us-eu': 'US + Europe tech',
  emerging: 'Emerging markets',
  indonesia: 'Indonesia local',
  creators: 'Creators + freelancers',
};

const state = { running: false, results: null, pitch: '', seed: null, mode: 'demo', shareText: '' };

// --- boot -----------------------------------------------------------------
const presetSel = $('preset');
for (const [k, v] of Object.entries(PRESETS)) {
  const o = document.createElement('option');
  o.value = k; o.textContent = v;
  presetSel.appendChild(o);
}
fetch('/api/health').then((r) => r.json()).then((h) => {
  const b = $('modeBadge');
  if (h.mode === 'live') { b.textContent = '● LIVE — Fireworks'; }
  else { b.textContent = '● DEMO MODE (no API key)'; b.classList.add('demo'); }
}).catch(() => {});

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
  const payload = {
    pitch: tab === 'pitch' ? $('pitch').value : '',
    url: tab === 'url' ? $('url').value : '',
    preset: presetSel.value,
    buyers: 1000,
  };
  if (!payload.pitch.trim() && !payload.url.trim()) { toast('Paste a pitch or a URL first'); return; }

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
  window.scrollTo({ top: 0 });

  const feed = $('feed');
  let done = 0, total = 1000, buys = 0, wtps = [], started = performance.now();
  let displayed = 0; // animated counter target

  const tick = setInterval(() => {
    if (displayed !== done) {
      displayed = Math.min(done, displayed + Math.max(1, Math.ceil((done - displayed) / 6)));
      $('counter').textContent = displayed.toLocaleString();
    }
  }, 40);

  try {
    const res = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.body) throw new Error(`server ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    stream: while (true) {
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
        switch (ev.type) {
          case 'run':
            total = ev.total; state.seed = ev.seed; state.mode = ev.mode;
            $('totalOut').textContent = total.toLocaleString();
            $('buyersHint').textContent = `${total.toLocaleString()} simulated buyers`;
            $('runStatus').textContent = ev.mode === 'live'
              ? `${ev.model} is interviewing ${total} buyers in parallel…`
              : 'Offline demo swarm (set FIREWORKS_API_KEY for live Nexus Auto calls)';
            started = performance.now();
            break;
          case 'status':
            $('runStatus').textContent = ev.msg;
            break;
          case 'warn':
            toast(ev.msg);
            break;
          case 'buyer': {
            done = ev.done;
            if (ev.buy) buys++;
            if (typeof ev.wtp === 'number') wtps.push(ev.wtp);
            addItem(feed, ev);
            if (done % 10 === 0 || done === total) {
              $('bar').style.width = `${(done / total) * 100}%`;
              $('chipConv').textContent = wtps.length ? `${Math.round((buys / done) * 100)}%` : '–';
              const med = median(wtps.filter((w) => w > 0));
              $('chipWtp').textContent = med ? `$${med}` : '–';
              const secs = Math.max(0.5, (performance.now() - started) / 1000);
              $('chipRate').textContent = `${Math.round(done / secs)}/s`;
            }
            break;
          }
          case 'stats':
            state.results = ev.stats;
            break;
          case 'verdict':
            state.verdict = ev.verdict;
            break;
          case 'done':
            state.shareText = ev.shareText || '';
            break stream;
          case 'error':
            throw new Error(ev.msg);
        }
      }
    }
    finish();
  } catch (e) {
    toast(e.message || 'Run failed');
    $('runStatus').textContent = `✗ ${e.message || 'Run failed'}`;
    $('inputCard').hidden = false;
  } finally {
    clearInterval(tick);
    state.running = false;
    $('startBtn').disabled = false;
  }
}

function finish() {
  $('runCard').hidden = true;
  if (!state.results) { $('inputCard').hidden = false; return; }
  renderResults(state.results, state.verdict || '');
  $('resultCard').hidden = false;
}

// --- feed -----------------------------------------------------------------
function addItem(feed, ev) {
  const el = document.createElement('div');
  el.className = 'fitem';
  el.innerHTML = `
    <span class="who">${esc(ev.persona.flag)} ${esc(ev.persona.segmentName)} · ${ev.persona.age}</span>
    <span class="txt">${esc(ev.reaction)}</span>
    ${ev.wtp > 0 ? `<span class="pill wtp">$${ev.wtp}/mo</span>` : ''}
    <span class="pill ${ev.buy ? 'buy' : 'pass'}">${ev.buy ? 'BUY' : 'PASS'}</span>`;
  feed.prepend(el);
  while (feed.children.length > 60) feed.lastChild.remove();
}

// --- results --------------------------------------------------------------
function renderResults(s, verdict) {
  const med = (a) => { const x = a.filter((v) => v > 0); if (!x.length) return 0; const t = [...x].sort((m, n) => m - n); const m = Math.floor(t.length / 2); return t.length % 2 ? t[m] : Math.round((t[m - 1] + t[m]) / 2); };

  $('verdict').textContent = verdict || '—';
  $('verdictMeta').innerHTML =
    `<b>${s.total}</b> buyers responded · <b>${s.conversionPct}%</b> would buy · median WTP <b>$${s.price.median || 0}/mo</b>` +
    (s.failed ? ` · <b>${s.failed}</b> calls failed` : '');

  const maxPct = Math.max(10, ...s.bySegment.map((r) => r.pct), ...s.byCountry.map((r) => r.pct));
  $('segRows').replaceChildren(...s.bySegment.map(barRow(maxPct, (r) => `${r.label}`)));
  $('countryRows').replaceChildren(...s.byCountry.map(barRow(maxPct, (r) => `${r.flag} ${r.label}`)));

  $('objections').replaceChildren(...(s.objections.length
    ? s.objections.map((o) => {
        const el = document.createElement('div');
        el.className = 'obj';
        el.innerHTML = `
          <div class="otop"><span class="otag">${esc(cap(o.tag))}</span><span class="ocount">${o.count} buyers · ${o.share}%</span></div>
          ${[...new Set(o.quotes || [])].slice(0, 2).map((q) => `<p class="oq">${esc(q)}</p>`).join('')}`;
        return el;
      })
    : [ Object.assign(document.createElement('p'), { className: 'hint', textContent: 'No dominant objections surfaced.' }) ]));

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
