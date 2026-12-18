'use strict';
// App logic: setup → chunked swarm fan-out → live run → demand report.
// One screen per state, so nothing important lives below the fold.

import { aggregate, fallbackVerdict, shareText } from '/lib/aggregate.js';

const $ = (id) => document.getElementById(id);
const SAMPLE_PITCH =
  'CollabDeck: a shared whiteboard for remote design teams. Real-time cursors, async video comments, and a version history your PM can actually read. $12/mo per seat, free for 3 boards.';

const state = {
  running: false,
  stopped: false,
  abort: null,
  mode: 'demo',
  model: '',
  seed: null,
  results: null,
  raw: [],
  verdict: '',
  shareText: '',
  chunkSize: 40,
  chunkParallel: 4,
  total: 1000,
  durationMs: 0,
  pitch: '',
  breakdown: 'segment',
  quoteTab: 'buy',
  showAll: false,
  panelInfo: null,
  panelFallbackShown: false,
  compareA: null,
  comparePending: false,
  fullPitch: '',
  presetOverride: '', // hidden power path: ?preset= deep link / API only; UI has no preset picker
  pitchBeforeRefine: null,
};

/* ── boot ─────────────────────────────────────────────────────────────── */

const audienceEl = $('audience');

fetch('/api/health')
  .then((r) => r.json())
  .then((h) => {
    const b = $('modeBadge');
    state.mode = h.mode === 'live' ? 'live' : 'demo';
    state.model = h.model || 'auto';
    b.textContent =
      h.mode === 'live'
        ? `Live inference · ${h.model && h.model !== 'auto' ? h.model : 'Nexus Auto'}`
        : 'Offline demo · no API key';
    b.classList.toggle('is-demo', h.mode !== 'live');
    b.title =
      h.mode === 'live'
        ? `Buyers are answered by ${h.model && h.model !== 'auto' ? h.model : 'Nexus Auto'} on Fireworks open-weight inference.`
        : 'No API key on this deployment, so buyers come from a deterministic offline simulation.';
    if (h.chunkSize) state.chunkSize = h.chunkSize;
    if (h.chunkParallel) state.chunkParallel = h.chunkParallel;
    if (h.buyers) state.total = h.buyers;
    $('panelSize').textContent = state.total.toLocaleString();
    $('liveTotal').textContent = state.total.toLocaleString();
  })
  .catch(() => {
    const b = $('modeBadge');
    b.textContent = 'Server unreachable';
    b.classList.add('is-down');
  });

/* ── views ────────────────────────────────────────────────────────────── */

const VIEWS = {
  setup: { title: 'Demand read', view: 'setupView', head: 'setupHead', actions: 'setupActions' },
  run: { title: 'Interviewing buyers', view: 'runView', head: 'runHead', actions: 'runActions' },
  report: { title: 'Demand read', view: 'reportView', head: 'reportHead', actions: 'reportActions' },
};

function showView(name) {
  for (const [key, v] of Object.entries(VIEWS)) {
    const on = key === name;
    $(v.view).hidden = !on;
    $(v.head).hidden = !on;
    $(v.actions).hidden = !on;
  }
  $('pageTitle').textContent = VIEWS[name].title;
  document.body.dataset.view = name;
  $('footRun').textContent = '';
  // keep keyboard/SR users anchored: the view that held focus is now hidden
  const title = $('pageTitle');
  if (!title.hasAttribute('tabindex')) title.setAttribute('tabindex', '-1');
  title.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

/* ── setup form ───────────────────────────────────────────────────────── */

let tab = 'pitch';
for (const t of document.querySelectorAll('.tab[data-tab]')) {
  t.addEventListener('click', () => {
    tab = t.dataset.tab;
    document.querySelectorAll('.tab[data-tab]').forEach((x) => {
      const on = x === t;
      x.classList.toggle('is-on', on);
      x.setAttribute('aria-pressed', String(on));
    });
    $('tabPitch').hidden = tab !== 'pitch';
    $('tabUrl').hidden = tab !== 'url';
  });
}

$('sampleBtn').addEventListener('click', () => {
  document.querySelector('.tab[data-tab="pitch"]').click();
  $('pitch').value = SAMPLE_PITCH;
  state.pitchBeforeRefine = null;
  $('undoRefineBtn').hidden = true;
  $('pitch').focus();
  $('pitch').setSelectionRange(SAMPLE_PITCH.length, SAMPLE_PITCH.length);
});

// Refine with AI: rough notes → one routed call → precise pitch (same language).
// Undo restores the raw notes if the rewrite loses something.
$('refineBtn').addEventListener('click', async () => {
  const btn = $('refineBtn');
  if (btn.disabled) return;
  document.querySelector('.tab[data-tab="pitch"]').click();
  const el = $('pitch');
  const text = el.value.trim();
  if (text.length < 8) {
    toast('Write a few words about the product first — rough notes are fine');
    el.focus();
    return;
  }
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Refining…';
  try {
    const r = await fetch('/api/refine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.pitch) throw new Error(j.error || j.note || 'Could not refine the pitch');
    state.pitchBeforeRefine = text;
    el.value = j.pitch;
    $('undoRefineBtn').hidden = false;
    toast('Pitch refined — edit anything that is off');
    el.focus();
  } catch (e) {
    toast(e?.message || 'Could not refine the pitch');
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});
$('undoRefineBtn').addEventListener('click', () => {
  if (state.pitchBeforeRefine == null) return;
  $('pitch').value = state.pitchBeforeRefine;
  state.pitchBeforeRefine = null;
  $('undoRefineBtn').hidden = true;
  $('pitch').focus();
});

// Suggest audiences from the pitch: one routed call returns 3-4 panel options;
// picking one fills the audience field (the panel itself is generated at run time).
async function pitchForSuggest() {
  const p = $('pitch').value.trim();
  if (p.length >= 20) return p;
  const u = $('url').value.trim();
  if (u) {
    const r = await fetch('/api/pitch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: u }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.pitch) throw new Error(j.error || 'Could not read that URL');
    return j.pitch;
  }
  return '';
}

function renderSuggestions(list) {
  const box = $('audienceSuggestions');
  box.replaceChildren(
    ...list.map((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sug' + (audienceEl.value.trim() === a.audience ? ' is-on' : '');
      b.innerHTML = `<span class="sug-label">${esc(a.label)}</span><span class="sug-aud">${esc(a.audience)}</span>${a.why ? `<span class="sug-why">${esc(a.why)}</span>` : ''}`;
      b.addEventListener('click', () => {
        audienceEl.value = a.audience;
        box.querySelectorAll('.sug').forEach((x) => x.classList.remove('is-on'));
        b.classList.add('is-on');
      });
      return b;
    }),
  );
  box.hidden = false;
}

$('suggestBtn').addEventListener('click', async () => {
  const btn = $('suggestBtn');
  if (btn.disabled) return;
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Suggesting…';
  try {
    const pitch = await pitchForSuggest();
    if (pitch.length < 20) throw new Error('Write your pitch first — audience suggestions come from it');
    const r = await fetch('/api/audiences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pitch }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.audiences)) throw new Error(j.error || j.note || 'Could not suggest audiences');
    renderSuggestions(j.audiences);
  } catch (e) {
    toast(e?.message || 'Could not suggest audiences');
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});

$('setupForm').addEventListener('submit', (e) => {
  e.preventDefault();
  start();
});
$('pitch').addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') start();
});

$('stopBtn').addEventListener('click', () => {
  if (!state.running) return;
  state.stopped = true;
  state.abort?.abort();
  $('stopBtn').disabled = true;
  $('runHead').textContent = 'Stopping. Reading what already landed…';
});
$('againBtn').addEventListener('click', () => {
  clearCompare();
  // fresh run: clear the audience override and any hidden preset override → Auto from pitch
  audienceEl.value = '';
  $('audienceSuggestions').hidden = true;
  state.presetOverride = '';
  $('setupHint').textContent = 'Runs in about a minute. No account, nothing stored.';
  $('setupHint').style.color = '';
  $('setupHint').removeAttribute('role');
  showView('setup');
  $('startBtn').disabled = false;
});
$('compareBtn').addEventListener('click', () => {
  if (!state.results) return;
  // Snapshot run A, return to setup with the same pitch/audience/preset.
  // The seed persists, so variant B runs on the exact same personas.
  state.compareA = { stats: state.results, pitch: state.pitch, verdict: state.verdict, seed: state.seed };
  state.comparePending = true;
  $('pitch').value = state.fullPitch || state.pitch || '';
  document.querySelector('.tab[data-tab="pitch"]').click();
  // auto-panel run: prefill the inferred audience so variant B gets the identical panel + personas
  audienceEl.value = state.panelInfo && !state.panelInfo.fallback && state.panelInfo.audience ? state.panelInfo.audience : '';
  showView('setup');
  $('setupHint').textContent = `Variant B: same ${state.total.toLocaleString()} personas (seed ${state.seed}). Change one thing — price, headline, offer — then run again.`;
  $('setupHint').style.color = '';
  $('setupHint').removeAttribute('role');
  $('startBtn').disabled = false;
});
function clearCompare() {
  state.compareA = null;
  state.comparePending = false;
  $('compareStrip').hidden = true;
}
async function copySummary() {
  if (!state.shareText) return false;
  try {
    await navigator.clipboard.writeText(state.shareText);
    return true;
  } catch {
    return false;
  }
}
$('copyBtn').addEventListener('click', async () => {
  const ok = await copySummary();
  toast(ok ? 'Summary copied to the clipboard' : 'Copy failed. Select the text instead');
});
$('csvBtn').addEventListener('click', exportCsv);

/* ── share ───────────────────────────────────────────────────────────── */

function buildShareCardFile() {
  if (!state.results) return Promise.resolve(null);
  const canvas = renderCard(
    state.results,
    state.shareText,
    state.mode,
    { pitch: state.pitch, seed: state.seed, stopped: state.stopped, host: location.host },
  );
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      resolve(blob ? new File([blob], 'demand-card.png', { type: 'image/png' }) : null);
    }, 'image/png');
  });
}

async function shareReport() {
  if (!state.results || !state.shareText) return;
  const payload = { title: '1000 Customers Before You Ship', text: state.shareText };
  if (navigator.share) {
    try {
      const file = await buildShareCardFile();
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ ...payload, files: [file] });
        return;
      }
      await navigator.share(payload);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  openShareModal();
}

function openShareModal() {
  if (!state.shareText) return;
  const text = state.shareText;
  const rerunUrl = (text.match(/Re-run: (\S+)/) || [])[1] || `${location.origin}/`;
  const links = [
    { label: 'WhatsApp', href: `https://wa.me/?text=${encodeURIComponent(text)}` },
    {
      label: 'X',
      href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(text.slice(0, 250))}&url=${encodeURIComponent(rerunUrl)}`,
    },
    {
      label: 'Telegram',
      href: `https://t.me/share/url?url=${encodeURIComponent(rerunUrl)}&text=${encodeURIComponent(text)}`,
    },
    { label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(rerunUrl)}` },
    {
      label: 'Email',
      href: `mailto:?subject=${encodeURIComponent(`Demand read: ${state.pitch || 'my pitch'}`)}&body=${encodeURIComponent(text)}`,
    },
  ];
  const box = $('shareLinks');
  box.replaceChildren(
    ...links.map((l) => {
      const a = document.createElement('a');
      a.className = 'share-link';
      a.href = l.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = l.label;
      return a;
    }),
  );
  $('shareModal').hidden = false;
  $('shareLinks').querySelector('a')?.focus();
}

function closeShareModal() {
  $('shareModal').hidden = true;
  $('shareBtn').focus();
}

$('shareBtn').addEventListener('click', shareReport);
$('shareClose').addEventListener('click', closeShareModal);
$('shareModal').addEventListener('click', (e) => {
  if (e.target === $('shareModal')) closeShareModal();
});
$('shareCopy').addEventListener('click', async () => {
  const ok = await copySummary();
  closeShareModal();
  toast(ok ? 'Summary copied to the clipboard' : 'Copy failed. Select the text instead');
});
let cardCanvasEl = null;
$('cardBtn').addEventListener('click', () => {
  if (!state.results) return;
  cardCanvasEl = renderCard(
    state.results,
    state.shareText,
    state.mode,
    { pitch: state.pitch, seed: state.seed, stopped: state.stopped, host: location.host },
    $('cardCanvas'),
  );
  $('cardModal').hidden = false;
  $('cardDownload').focus();
});
$('cardDownload').addEventListener('click', () => {
  if (cardCanvasEl) downloadCard(cardCanvasEl);
});
$('cardShare').addEventListener('click', async () => {
  if (!cardCanvasEl) return;
  try {
    const blob = await new Promise((resolve) => cardCanvasEl.toBlob(resolve, 'image/png'));
    const file = blob ? new File([blob], 'demand-card.png', { type: 'image/png' }) : null;
    if (navigator.share && file && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ title: '1000 Customers Before You Ship', text: state.shareText || '', files: [file] });
      return;
    }
    if (navigator.share) {
      await navigator.share({ title: '1000 Customers Before You Ship', text: state.shareText || '' });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  downloadCard(cardCanvasEl);
  toast('Image sharing is not supported here — PNG downloaded instead');
});
$('cardClose').addEventListener('click', closeCardModal);
$('cardModal').addEventListener('click', (e) => {
  if (e.target === $('cardModal')) closeCardModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('cardModal').hidden) closeCardModal();
  else if (!$('shareModal').hidden) closeShareModal();
});
function closeCardModal() {
  $('cardModal').hidden = true;
  $('cardBtn').focus();
}

/* ── run ──────────────────────────────────────────────────────────────── */

async function start() {
  if (state.running) return;
  const urlMode = tab === 'url';
  const url = urlMode ? $('url').value.trim() : '';
  let pitch = urlMode ? '' : $('pitch').value.trim();
  if (!pitch && !url) {
    toast(urlMode ? 'Paste a landing page URL first' : 'Write the pitch first');
    (urlMode ? $('url') : $('pitch')).focus();
    return;
  }

  state.running = true;
  state.stopped = false;
  state.abort = new AbortController();
  state.results = null;
  state.raw = [];
  state.verdict = '';
  state.shareText = '';
  state.showAll = false;
  state.panelInfo = null;
  state.panelFallbackShown = false;
  state.modelMix = null;
  state.srBucket = -1;
  const audience = audienceEl.value.trim().slice(0, 120);
  $('setupHint').textContent = 'Runs in about a minute. No account, nothing stored.';
  $('setupHint').style.color = '';
  $('setupHint').removeAttribute('role');
  $('startBtn').disabled = true;
  $('stopBtn').disabled = false;
  showView('run');
  $('feed').replaceChildren(emptyLine('Waiting for the first buyers to answer…'));
  $('liveSegs').replaceChildren(emptyLine('A segment appears once one of its buyers has answered.'));
  $('liveSr').textContent = '';
  $('liveCount').textContent = '0';
  $('liveConv').textContent = '–';
  $('liveWtp').textContent = '–';
  $('liveRate').textContent = '–';
  $('bar').style.width = '0%';
  $('progressBar').setAttribute('aria-valuenow', '0');
  $('runHead').textContent = 'Waking the swarm…';

  // elapsed timer for slow pre-swarm steps (URL fetch, panel build) so the screen never looks hung
  let waitTick = null;
  const stopWait = () => {
    if (waitTick) clearInterval(waitTick);
    waitTick = null;
  };
  const waitHead = (label) => {
    stopWait();
    const t0 = performance.now();
    const paint = () => {
      const s = Math.floor((performance.now() - t0) / 1000);
      $('runHead').textContent = s >= 1 ? `${label} ${s}s…` : `${label}…`;
    };
    paint();
    waitTick = setInterval(paint, 500);
  };
  const total = state.total;
  const chunkSize = state.chunkSize;
  const seed = state.seed ?? Math.floor(Math.random() * 2 ** 31);
  state.seed = seed;
  const preset = state.presetOverride || 'global';
  const startedAt = performance.now();
  const modelTally = new Map();

  const queue = [];
  const results = new Array(total);
  let done = 0;
  let buys = 0;
  let failed = 0;
  let drained = 0;
  let mode = state.mode;
  const wtps = [];
  const segTally = new Map();
  const feed = $('feed');

  // The counter climbs smoothly even when a whole batch lands at once; a deep-linked run
  // (?auto=1) renders at once instead of pacing itself for the camera.
  const pace = new URLSearchParams(location.search).get('auto') === '1' ? 2000 : 6;
  const drain = setInterval(() => {
    const batch = queue.length > 120 ? 60 : pace;
    for (let k = 0; k < batch && queue.length; k++) {
      const ev = queue.shift();
      drained++;
      if (ev.buy) buys++;
      if (typeof ev.wtp === 'number' && ev.wtp > 0) wtps.push(ev.wtp);
      const key = ev.segmentName || 'Unknown';
      if (!segTally.has(key)) segTally.set(key, { n: 0, buys: 0 });
      const t = segTally.get(key);
      t.n++;
      if (ev.buy) t.buys++;
      addFeedItem(feed, ev);
      if (drained % 8 === 0) paintLive(segTally, drained, buys, wtps, startedAt, total);
    }
  }, 40);

  try {
    if (urlMode) {
      waitHead('Fetching the landing page (usually a few seconds)');
      const r = await fetch('/api/pitch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
        signal: state.abort.signal,
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'could not fetch that URL');
      pitch = j.pitch;
      stopWait();
    }
    if (!pitch || pitch.length < 20) throw new Error('The pitch is too short to judge. Give it 20 characters or more.');
    state.fullPitch = pitch;
    if (pitch.length > 800) toast('Long pitch — buyers judge the first 800 characters.');

    // Panel: one call before the swarm.
    // - audience typed/picked → custom panel for that audience
    // - empty → auto panel inferred from the pitch (default)
    // - hidden presetOverride (deep link/API) → preset panel, no call
    // Any failure/demo falls back to the neutral general-consumer panel, never tech presets.
    let useAudience = '';
    let useAuto = false;
    let useGeneral = false;
    const applyFallback = (pj, baseNote) => {
      state.panelInfo = {
        auto: useAuto || Boolean(pj && pj.auto),
        audience: (pj && pj.audience) || 'General consumers',
        segments: (pj && pj.segments) || 6,
        fallback: true,
        general: true,
        note: (pj && pj.note) || baseNote,
      };
      useGeneral = true;
      toast(state.panelInfo.note);
      $('feed').replaceChildren(emptyLine('Waiting for the first buyers to answer…'));
    };
    if (audience) {
      $('feed').replaceChildren(emptyLine(`Building a custom panel for “${audience}” — one model call.`));
      waitHead(`Building a panel for “${audience}” (usually 5–20s, up to 45s)`);
      try {
        const pr = await fetch('/api/panel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audience }),
          signal: state.abort.signal,
        });
        const pj = await pr.json();
        stopWait();
        if (pr.ok && pj && pj.panel && !pj.fallback) {
          useAudience = audience;
          state.panelInfo = { audience: pj.audience || audience, segments: pj.panel.segments.length, fallback: false, note: pj.note };
          $('feed').replaceChildren(emptyLine(`Panel ready: ${state.panelInfo.segments} sub-segments of “${state.panelInfo.audience}”.`));
        } else {
          applyFallback(pj, `Could not build a panel for “${audience}” — using a general consumer panel instead.`);
        }
      } catch (e) {
        stopWait();
        if (state.stopped) throw e;
        applyFallback(null, `Could not build a panel for “${audience}” — using a general consumer panel instead.`);
      }
    } else if (!state.presetOverride) {
      $('feed').replaceChildren(emptyLine('Building a panel from your pitch — one model call.'));
      waitHead('Building a panel from your pitch (usually 5–20s, up to 45s)');
      try {
        const pr = await fetch('/api/panel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ auto: true, pitch }),
          signal: state.abort.signal,
        });
        const pj = await pr.json();
        stopWait();
        if (pr.ok && pj && pj.panel && !pj.fallback) {
          useAuto = true;
          state.panelInfo = {
            auto: true,
            audience: pj.audience || pj.panel.audience || '',
            segments: pj.panel.segments.length,
            fallback: false,
            note: pj.note,
          };
          $('feed').replaceChildren(
            emptyLine(`Panel ready: ${state.panelInfo.segments} sub-segments of “${state.panelInfo.audience}” (from your pitch).`),
          );
        } else {
          useAuto = true;
          applyFallback(pj, 'Could not build a panel from your pitch — using a general consumer panel instead.');
        }
      } catch (e) {
        stopWait();
        if (state.stopped) throw e;
        useAuto = true;
        applyFallback(null, 'Could not build a panel from your pitch — using a general consumer panel instead.');
      }
    }
    stopWait();
    if (state.stopped) throw new Error('stopped');

    const chunks = Math.ceil(total / chunkSize);
    $('runHead').textContent = `Interviewing ${total.toLocaleString()} buyers in ${chunks} parallel batches. One fast model call each.`;

    const runChunk = async (chunkIndex) => {
      const res = await fetch('/api/chunk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pitch, preset, seed, buyers: total, chunkIndex, chunkSize, audience: useAudience, auto: useAuto, generalPanel: useGeneral }),
        signal: state.abort.signal,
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
          try {
            ev = JSON.parse(line);
          } catch {
            continue;
          }
          if (ev.type === 'meta') {
            mode = ev.mode;
            if (ev.mode === 'live') {
              state.model = ev.model || state.model;
              $('runHead').textContent = `${state.model === 'auto' ? 'Nexus Auto' : state.model} is interviewing ${total.toLocaleString()} buyers in parallel.`;
            }
            // defensive: the panel can also fall back per batch (cache miss on the server)
            if (ev.panel && ev.panel.fallback && !state.panelFallbackShown) {
              state.panelFallbackShown = true;
              if (!state.panelInfo || !state.panelInfo.fallback) {
                state.panelInfo = ev.panel;
                toast(ev.panel.note || 'Custom panel unavailable — using a general consumer panel instead.');
              }
            } else if (ev.panel && !state.panelInfo) {
              state.panelInfo = ev.panel;
            }
          } else if (ev.type === 'buyer') {
            results[ev.i] = { ok: true, value: ev };
            state.raw[ev.i] = ev;
            if (ev.model) modelTally.set(ev.model, (modelTally.get(ev.model) || 0) + 1);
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

    // bounded scheduler: keep `chunkParallel` batches in flight, never all of them
    let nextChunk = 0;
    await Promise.all(
      Array.from({ length: Math.min(state.chunkParallel, chunks) }, async () => {
        while (nextChunk < chunks) {
          const i = nextChunk++;
          if (state.stopped) return;
          try {
            await runChunk(i);
          } catch {
            /* failed slots are counted from missing results below */
          }
        }
      }),
    );

    // let the feed drain before the report replaces it
    await new Promise((resolve) => {
      const t = setInterval(() => {
        if (!queue.length && drained >= done - failed) {
          clearInterval(t);
          resolve();
        }
      }, 60);
    });
    clearInterval(drain);
    state.durationMs = performance.now() - startedAt;
    $('bar').style.width = '100%';
    $('progressBar').setAttribute('aria-valuenow', '100');
    paintLive(segTally, Math.max(0, done - failed), buys, wtps, startedAt, total);

    const stats = aggregate(results.filter(Boolean));
    // honest failure count: missing slots when the run finished; explicit fails when stopped early
    stats.failed = state.stopped ? failed : Math.max(0, total - stats.total);
    stats.requested = total;
    if (!stats.total) throw new Error('No buyer answered. Check the API key and the model.');
    state.mode = mode;
    state.results = stats;
    state.modelMix = [...modelTally.entries()].sort((a, b) => b[1] - a[1]);

    $('runHead').textContent = 'Writing the verdict…';
    try {
      const vr = await fetch('/api/verdict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stats }),
        signal: state.abort.signal,
      });
      const vj = await vr.json();
      state.verdict = vj.verdict || fallbackVerdict(stats);
    } catch {
      state.verdict = fallbackVerdict(stats);
    }

    state.pitch = pitch.replace(/\s+/g, ' ').trim().slice(0, 220);
    const rerun = new URLSearchParams({ pitch: pitch.slice(0, 600), seed: String(seed), auto: '1' });
    if (state.presetOverride) rerun.set('preset', state.presetOverride);
    if (useAudience) rerun.set('audience', useAudience);
    let share = shareText({ pitch, stats, verdict: state.verdict, seed, mode, modelMix: state.modelMix });
    if (state.comparePending && state.compareA) {
      const a = state.compareA.stats;
      const d = stats.conversionPct - a.conversionPct;
      share += `\nVariant B vs A (same seed ${seed}): sign-up ${a.conversionPct}% → ${stats.conversionPct}% (${d >= 0 ? '+' : '−'}${Math.abs(d)}pt) · median $${a.price.median} → $${stats.price.median} USD/mo`;
    }
    state.shareText = share + `\nRe-run: ${location.origin}/?${rerun}`;
    finish(pitch);
  } catch (e) {
    clearInterval(drain);
    stopWait();
    if (state.stopped) {
      if (state.results) { finish(); return; }
      toast('Run stopped');
      showView('setup');
      return;
    }
    const msg = e && e.message ? e.message : 'Run failed';
    toast(msg);
    showView('setup');
    $('setupHint').textContent = msg;
    $('setupHint').style.color = 'var(--negative)';
    $('setupHint').setAttribute('role', 'alert');
  } finally {
    clearInterval(drain);
    stopWait();
    state.running = false;
    $('startBtn').disabled = false;
  }
}

function paintLive(segTally, count, buys, wtps, startedAt, total) {
  $('liveCount').textContent = count.toLocaleString();
  $('bar').style.width = `${Math.min(100, (count / total) * 100)}%`;
  $('progressBar').setAttribute('aria-valuenow', String(Math.round(Math.min(100, (count / total) * 100))));
  $('liveConv').textContent = count ? `${Math.round((buys / count) * 100)}%` : '–';
  const sorted = [...wtps].sort((a, b) => a - b);
  const med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  $('liveWtp').textContent = med ? `$${med}` : '–';
  const secs = Math.max(0.5, (performance.now() - startedAt) / 1000);
  $('liveRate').textContent = count ? `${Math.round(count / secs)}` : '–';
  // throttled screen-reader status instead of a flood of live feed items
  const srBucket = Math.floor(count / 100);
  if (srBucket !== state.srBucket) {
    state.srBucket = srBucket;
    $('liveSr').textContent = `${count} of ${total} buyers interviewed${count ? ` · ${Math.round((buys / count) * 100)}% would sign up` : ''}`;
  }

  const rows = [...segTally.entries()]
    .map(([label, t]) => ({ label, n: t.n, pct: t.n ? Math.round((t.buys / t.n) * 100) : 0 }))
    .sort((a, b) => b.pct - a.pct || b.n - a.n)
    .slice(0, 8);
  if (!rows.length) return;
  $('liveSegs').replaceChildren(...rows.map(liveSegRow));
}

function liveSegRow(r) {
  const el = document.createElement('div');
  el.className = 'rank-row';
  el.innerHTML = `
    <span class="r-label">${esc(r.label)}</span>
    <span class="r-bar">${r.pct ? `<i style="width:${Math.max(3, r.pct)}%"></i>` : ''}</span>
    <span class="r-pct">${r.pct}%</span>`;
  return el;
}

function addFeedItem(feed, ev) {
  const placeholder = feed.querySelector('.empty');
  if (placeholder) placeholder.remove();
  const el = document.createElement('div');
  el.className = 'fitem';
  const who = [ev.segmentName || 'Buyer', ev.age ? `${ev.age}` : '', ev.countryName || ''].filter(Boolean).join(' · ');
  el.innerHTML = `
    <p class="txt">${esc(ev.reaction || '')}</p>
    <div class="fmeta">
      <span class="who">${esc(who)}</span>
      ${ev.wtp > 0 ? `<span class="wtp">$${ev.wtp} USD/mo</span>` : ''}
      <span class="tag ${ev.buy ? 'buy' : 'pass'}">${ev.buy ? 'Would sign up' : 'Passed'}</span>
    </div>`;
  feed.prepend(el);
  while (feed.children.length > 40) feed.lastChild.remove();
}

/* ── report ───────────────────────────────────────────────────────────── */

function finish() {
  if (state.comparePending) state.comparePending = false;
  showView('report');
  renderReport(state.results, state.verdict);
  const secs = Math.round(state.durationMs / 1000);
  $('footRun').textContent = `${state.total.toLocaleString()} buyers · ${secs}s · seed ${state.seed}`;
}



function renderReport(s, verdict) {
  $('verdict').textContent = verdict || '—';

  const best = s.bySegment.find((x) => x.n >= 5) || s.bySegment[0];
  const paid = s.total - Math.round((s.payingPct / 100) * s.total);
  const mix =
    state.mode === 'live' && state.modelMix && state.modelMix.length
      ? `Nexus Auto: ${state.modelMix
          .slice(0, 3)
          .map(([m, n]) => `${m} ×${n}`)
          .join(' · ')}${state.modelMix.length > 3 ? ` +${state.modelMix.length - 3} more` : ''}`
      : '';
  const meta = [
    `${s.total.toLocaleString()} simulated buyers answered${state.stopped ? ' (run stopped early)' : ''}`,
    s.failed ? `${s.failed} calls failed` : '',
    state.panelInfo
      ? state.panelInfo.fallback
        ? state.panelInfo.note
        : `${state.panelInfo.auto ? 'auto panel' : 'panel'}: ${state.panelInfo.segments} sub-segments of “${state.panelInfo.audience}”`
      : state.presetOverride
        ? `preset panel: ${state.presetOverride}`
        : '',
    mix,
    `${Math.round(state.durationMs / 1000)}s`,
    `seed ${state.seed}`,
    state.mode === 'live'
      ? `${state.model === 'auto' ? 'Nexus Auto' : state.model} · live inference · simulated panel`
      : 'offline demo · simulated panel',
  ].filter(Boolean);
  $('runMeta').textContent = meta.join(' · ');
  $('runPitch').textContent = state.pitch ? `Tested: ${state.pitch}` : '';

  // Nexus routing detail: collapsed by default so the report stays clean;
  // opens into the live routing evidence (per-model counts from API responses).
  const nd = $('nexusDetails');
  if (state.mode === 'live' && state.modelMix && state.modelMix.length) {
    const routed = s.total + 1 + (state.panelInfo && !state.panelInfo.fallback ? 1 : 0);
    const mixRows = state.modelMix
      .map(([m, n]) => `${m} ×${n} (${Math.round((n / s.total) * 100)}%)`)
      .join(' · ');
    $('nexusBody').textContent =
      `${routed} calls routed via Nexus Auto (model: "auto") — ${s.total} buyer reactions · 1 verdict` +
      `${state.panelInfo && !state.panelInfo.fallback ? ' · 1 audience panel' : ''}. ` +
      `Models that answered: ${mixRows}. ` +
      `Each buyer is one stateless JSON completion (reasoning_effort: none). ` +
      `The seed fixes the ${state.total.toLocaleString()} personas, not the answers.`;
    nd.hidden = false;
  } else if (state.mode === 'demo') {
    $('nexusBody').textContent =
      'Offline demo mode — no model calls were made. Answers are deterministic simulated reactions; ' +
      'the persona generator, aggregation and UI are the same code as live mode.';
    nd.hidden = false;
  } else {
    nd.hidden = true;
  }

  // KPI strip: the answer figure leads, the rest stay siblings
  $('kpis').replaceChildren(
    kpi('Would sign up', `${s.conversionPct}%`, `${s.buys.toLocaleString()} of ${s.total.toLocaleString()} buyers said yes`, true),
    kpi('Median would pay', `$${s.price.median}`, 'middle of the buyers who named a price', false, ' USD/mo'),
    kpi('Price sweet spot', `$${s.price.sweetSpot}`, 'the median, rounded to a listable price', false, ' USD/mo'),
    kpi('Would pay nothing', `${100 - s.payingPct}%`, `${paid.toLocaleString()} buyers named no price`, false),
    kpi('Best segment', best ? best.label : '—', best ? `${best.pct}% would sign up · ${best.n} buyers` : 'no segment data', false, '', true),
  );

  renderBreakdown(s);
  renderObjections(s);
  renderPrice(s);
  renderQuotes(s);

  const wtpNote =
    state.panelInfo && !state.panelInfo.fallback
      ? ' Buyers answered willingness to pay in USD/month; stated budgets are in the panel’s local currency.'
      : '';
  $('priceCap').textContent =
    (s.price.median > 0
      ? `How many buyers land in each price band. The marker is the sweet spot, $${s.price.sweetSpot} USD/mo. Quartiles and medians cover only the buyers who named a price above zero.`
      : 'How many buyers land in each price band. Nobody named a price above zero on this pitch.') + wtpNote;

  renderCompare();
}

// Variant B vs A on the same personas (same seed + panel). Relative deltas are the
// decision-grade read: an absolute "% would sign up" has no baseline, "B beats A by
// +6pt on identical people" does.
function renderCompare() {
  const el = $('compareStrip');
  const a = state.compareA;
  const b = state.results;
  if (!a || !b || a.stats === b || a.seed !== state.seed) {
    el.hidden = true;
    return;
  }
  const bestOf = (s) => s.bySegment.find((x) => x.n >= 5) || s.bySegment[0];
  const pctPt = (x, y) => {
    const d = y - x;
    return d === 0 ? '±0pt' : `${d > 0 ? '+' : '−'}${Math.abs(d)}pt`;
  };
  const money = (x, y) => {
    const d = y - x;
    return d === 0 ? '±$0' : `${d > 0 ? '+' : '−'}$${Math.abs(d)}`;
  };
  const aBest = bestOf(a.stats);
  const bBest = bestOf(b);
  const aObj = a.stats.objections[0];
  const bObj = b.objections[0];
  const rows = [
    {
      label: 'Would sign up',
      a: `${a.stats.conversionPct}%`,
      b: `${b.conversionPct}%`,
      delta: pctPt(a.stats.conversionPct, b.conversionPct),
      good: b.conversionPct >= a.stats.conversionPct,
    },
    {
      label: 'Median would pay',
      a: `$${a.stats.price.median}`,
      b: `$${b.price.median}`,
      delta: money(a.stats.price.median, b.price.median),
      good: b.price.median >= a.stats.price.median,
    },
    {
      label: 'Top objection',
      a: aObj ? aObj.label : 'None',
      b: bObj ? bObj.label : 'None',
      delta: aObj && bObj && aObj.tag === bObj.tag ? 'same' : 'shifted',
      good: null,
    },
    {
      label: 'Best segment',
      a: aBest ? `${aBest.label} (${aBest.pct}%)` : '—',
      b: bBest ? `${bBest.label} (${bBest.pct}%)` : '—',
      delta: aBest && bBest && aBest.label === bBest.label ? 'same' : 'changed',
      good: null,
    },
  ];
  el.innerHTML = `
    <div class="panel-head">
      <h2>Variant B vs A — same ${b.total.toLocaleString()} personas, seed ${state.seed}</h2>
      <button type="button" class="more" id="compareClear">Clear comparison</button>
    </div>
    <p class="cap">A: ${esc(a.pitch || '—')} → B: ${esc(state.pitch || '—')}</p>
    <div class="compare-grid">
      ${rows
        .map(
          (r) => `
        <div class="compare-row">
          <span class="c-label">${esc(r.label)}</span>
          <span class="c-a">${esc(r.a)}</span>
          <span class="c-arrow">→</span>
          <span class="c-b">${esc(r.b)}</span>
          <span class="c-delta ${r.good === true ? 'up' : r.good === false ? 'down' : ''}">${esc(r.delta)}</span>
        </div>`,
        )
        .join('')}
    </div>`;
  el.hidden = false;
  $('compareClear').addEventListener('click', clearCompare);
}

function kpi(label, value, sub, lead, unit = '', small = false) {
  const el = document.createElement('div');
  el.className = lead ? 'kpi lead' : 'kpi';
  el.innerHTML = `
    <span class="k-label">${esc(label)}</span>
    <span class="k-value"${small ? ' style="font-size:18px;font-weight:500"' : ''}>${esc(value)}${unit ? `<span class="unit">${esc(unit)}</span>` : ''}</span>
    <span class="k-sub">${esc(sub)}</span>`;
  return el;
}

const BREAK_CAPS = {
  segment: 'Would-sign-up rate per segment, with how many buyers were in it and what they would pay.',
  country: 'Would-sign-up rate per country. Small panels swing hard, so read the buyer count beside the rate.',
  budget: 'What buyers said their monthly budget was, against what they would actually pay for this.',
  age: 'Would-sign-up rate by age. Under-25s usually say no first; if the over-35s carry it, that is who to write for.',
};
const BREAK_HEADS = { segment: 'Segment', country: 'Country', budget: 'Stated budget', age: 'Age' };

function renderBreakdown(s) {
  const kind = state.breakdown;
  const source =
    kind === 'country' ? s.byCountry : kind === 'budget' ? s.byBudget : kind === 'age' ? s.byAge : s.bySegment;
  $('breakCap').textContent =
    BREAK_CAPS[kind] +
    (kind === 'budget' && state.panelInfo && !state.panelInfo.fallback
      ? ' Stated budgets are in this audience’s local currency; “Median would pay” is always USD/month.'
      : '');
  for (const t of document.querySelectorAll('.tab[data-break]')) {
    const on = t.dataset.break === kind;
    t.classList.toggle('is-on', on);
    t.setAttribute('aria-pressed', String(on));
  }

  const maxPct = Math.max(10, ...source.map((r) => r.pct));
  const rows = state.showAll ? source : source.slice(0, 7);
  const head = document.createElement('div');
  head.className = 'rank-head';
  head.innerHTML = `<span>${BREAK_HEADS[kind] || 'Group'}</span><span></span><span>Would sign up</span><span>Buyers</span><span>Median would pay</span>`;

  const body = rows.length
    ? rows.map((r) => {
        const el = document.createElement('div');
        el.className = 'rank-row';
        el.innerHTML = `
          <span class="r-label">${esc(r.label)}</span>
          <span class="r-bar"><i style="width:${Math.max(2, (r.pct / maxPct) * 100)}%"></i></span>
          <span class="r-pct">${r.pct}%</span>
          <span class="r-n">${r.n}<span class="n-word"> buyers</span></span>
          <span class="r-wtp">${r.medWtp ? `$${r.medWtp} USD/mo` : '—'}</span>`;
        return el;
      })
    : [emptyLine('No group data for this run.')];

  $('breakRows').replaceChildren(head, ...body);

  const more = $('breakMore');
  if (source.length > 7) {
    more.hidden = false;
    more.textContent = state.showAll ? 'Show top 7 only' : `Show all ${source.length}`;
  } else {
    more.hidden = true;
  }
}

for (const t of document.querySelectorAll('.tab[data-break]')) {
  t.addEventListener('click', () => {
    state.breakdown = t.dataset.break;
    state.showAll = false;
    if (state.results) renderBreakdown(state.results);
  });
}
$('breakMore').addEventListener('click', () => {
  state.showAll = !state.showAll;
  if (state.results) renderBreakdown(state.results);
});

function renderObjections(s) {
  const totalTagged = s.objections.reduce((n, o) => n + o.count, 0);
  $('objMeta').textContent = totalTagged ? `${totalTagged.toLocaleString()} objections · ${s.total.toLocaleString()} buyers` : '';
  if (!s.objections.length) {
    $('objections').replaceChildren(emptyLine('No buyer named an objection. Everyone either bought or said nothing was in the way.'));
    return;
  }
  const max = Math.max(...s.objections.map((o) => o.count));
  $('objections').replaceChildren(
    ...s.objections.slice(0, 5).map((o, i) => {
      const el = document.createElement('div');
      el.className = i === 0 ? 'obj is-top' : 'obj';
      el.innerHTML = `
        <div class="obj-top">
          <span class="obj-label">${esc(o.label)}</span>
          <span class="obj-count">${o.count} buyers · ${o.share}% of rejections</span>
        </div>
        <div class="obj-bar"><i style="width:${Math.max(3, (o.count / max) * 100)}%"></i></div>
        ${i < 3 && o.quotes.length ? o.quotes.slice(0, 2).map((q) => `<p class="obj-q">${esc(q)}</p>`).join('') : ''}`;
      return el;
    }),
  );
}

function renderPrice(s) {
  const bars = s.price.bars;
  const labels = bars.map((b) => b.label);
  const values = bars.map((b) => b.count);
  const bounds = [[0, 0], [1, 10], [11, 25], [26, 50], [51, 100], [101, 200], [201, Infinity]];
  const spot = s.price.sweetSpot;
  const spotIdx = bounds.findIndex(([a, b]) => spot >= a && spot <= b);
  const chart = $('priceChart');
  chart.replaceChildren();

  // A phone gets the same data as a bar list: seven columns cannot carry their labels at 390px.
  if (window.innerWidth < 700) {
    $('pricePcts').replaceChildren();
    const max = Math.max(1, ...values);
    const head = document.createElement('div');
    head.className = 'rank-head';
    head.innerHTML = '<span>Price band</span><span></span><span>Buyers</span>';
    chart.replaceChildren(
      head,
      ...bars.map((b, i) => {
        const el = document.createElement('div');
        el.className = 'rank-row';
        el.innerHTML = `
          <span class="r-label">${esc(b.label)}${i === spotIdx ? ' <small>sweet spot</small>' : ''}</span>
          <span class="r-bar"><i style="width:${Math.max(2, (b.count / max) * 100)}%;${i === spotIdx ? '' : 'background:#4f4f4f'}"></i></span>
          <span class="r-pct">${b.count}</span>`;
        return el;
      }),
    );
    return;
  }

  if (typeof Charts === 'undefined') return;
  Charts.bars(chart, {
    labels,
    values,
    height: window.innerWidth < 700 ? 200 : 240,
    highlight: spotIdx >= 0 ? spotIdx : null,
    format: (v) => `${v} buyer${v === 1 ? '' : 's'}`,
    annotations: spotIdx > 0 ? [{ at: spotIdx, label: `Sweet spot $${spot} USD/mo`, short: `$${spot}/mo` }] : undefined,
  });

  const pct = (n) => `${Math.round((n / Math.max(1, s.total)) * 100)}%`;
  $('pricePcts').replaceChildren(
    pctCell('Payers: bottom quarter', s.price.p25 ? `$${s.price.p25} USD/mo` : '$0'),
    pctCell('Payers: half up to', s.price.median ? `$${s.price.median} USD/mo` : '$0'),
    pctCell('Payers: top quarter', s.price.p75 ? `$${s.price.p75} USD/mo` : '$0'),
    pctCell('Payers: top 10%', s.price.p90 ? `$${s.price.p90} USD/mo` : '$0'),
  );
}

function pctCell(label, value) {
  const el = document.createElement('div');
  el.className = 'pctcell';
  el.innerHTML = `<span>${esc(label)}</span><b>${esc(value)}</b>`;
  return el;
}

function renderQuotes(s) {
  const kind = state.quoteTab;
  for (const t of document.querySelectorAll('.tab[data-quotes]')) {
    const on = t.dataset.quotes === kind;
    t.classList.toggle('is-on', on);
    t.setAttribute('aria-pressed', String(on));
  }
  const all = kind === 'buy' ? s.quotes.buy : s.quotes.pass;
  const list = all.slice(0, 5);
  if (!list.length) {
    $('quotes').replaceChildren(emptyLine(kind === 'buy' ? 'No buyer said yes on this pitch.' : 'Nobody passed. Every buyer would sign up.'));
    return;
  }
  const rows = list.map((q) => {
      const el = document.createElement('div');
      el.className = 'quote';
      const meta = [q.segmentName, q.age ? `${q.age}` : '', q.countryName].filter(Boolean).join(' · ');
      el.innerHTML = `
        <p>“${esc(q.reaction)}”</p>
        <div class="q-meta"><span>${esc(meta)}</span>${q.wtp ? `<b>$${q.wtp} USD/mo</b>` : '<span>no price named</span>'}</div>`;
      return el;
    });
  if (all.length < 4) {
    const note = document.createElement('p');
    note.className = 'cap';
    note.textContent =
      kind === 'buy'
        ? `Only ${all.length} of ${s.total} buyers said yes on this run. The Passed tab holds the rest.`
        : `Only ${all.length} of ${s.total} buyers passed on this run. The Would sign up tab holds the rest.`;
    rows.push(note);
  }
  $('quotes').replaceChildren(...rows);
}

for (const t of document.querySelectorAll('.tab[data-quotes]')) {
  t.addEventListener('click', () => {
    state.quoteTab = t.dataset.quotes;
    if (state.results) renderQuotes(state.results);
  });
}

function emptyLine(text) {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  return p;
}

/* ── export ───────────────────────────────────────────────────────────── */

function exportCsv() {
  const rows = state.raw.filter(Boolean);
  if (!rows.length) return;
  const cols = [
    ['buyer', (r) => r.i],
    ['segment', (r) => r.segmentName],
    ['country', (r) => r.countryName],
    ['age', (r) => r.age],
    ['role', (r) => r.role],
    ['stated_budget', (r) => r.budget],
    ['would_sign_up', (r) => (r.buy ? 'yes' : 'no')],
    ['would_pay_usd_month', (r) => r.wtp],
    ['objection_tag', (r) => r.tag],
    ['reaction', (r) => r.reaction],
    ['objection', (r) => r.objection],
  ];
  const q = (v) => {
    let s = v == null ? '' : String(v);
    // neutralize spreadsheet formula injection from LLM/pitch-derived text
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    `# 1000 Customers Before You Ship — simulated panel, not real customers`,
    `# pitch: ${(state.pitch || '').replace(/[\r\n]+/g, ' ')} · seed ${state.seed} · ${state.mode === 'live' ? 'live simulated panel' : 'offline demo panel'}`,
    cols.map(([name]) => name).join(','),
  ];
  for (const r of rows) lines.push(cols.map(([, get]) => q(get(r))).join(','));
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `demand-read-${state.seed}-${rows.length}-buyers.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(`Exported ${rows.length} buyer rows`);
}

/* ── utils ────────────────────────────────────────────────────────────── */

function esc(s) {
  const d = document.createElement('span');
  d.textContent = String(s ?? '');
  return d.innerHTML;
}
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

/* ── deep link: ?pitch=…&preset=…&seed=…&auto=1 ───────────────────────── */

const params = new URLSearchParams(location.search);
if (params.get('pitch')) $('pitch').value = params.get('pitch').slice(0, 2000);
if (params.get('audience')) {
  $('audience').value = params.get('audience').slice(0, 120);
}
// hidden power path: explicit preset from a deep link / API (UI has no preset picker)
if (params.get('preset') && params.get('preset') !== 'auto') {
  state.presetOverride = params.get('preset').slice(0, 40);
}
if (params.get('seed') && Number(params.get('seed')) > 0) state.seed = Math.floor(Number(params.get('seed')));
if (params.get('auto') === '1' && $('pitch').value.trim()) {
  // wait for /api/health so the panel size and mode are known before the run starts
  const kick = () => start();
  setTimeout(kick, 350);
}
