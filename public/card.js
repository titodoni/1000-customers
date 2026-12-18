'use strict';
// Shareable 1200x630 result card, rendered client-side on canvas.
// Same look as the screen: flat black ground, elevation by lightness, one orange data hue.

function renderCard(stats, shareText, mode, meta = {}, target = null) {
  const W = 1200, H = 630;
  const c = target || document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');

  const INK = '#1b1a17', MUTED = '#5b574e', FAINT = '#6f6a5f';
  const SURFACE = '#fdfcfa', RULE = '#e0dcd2', ACCENT = '#c8450e', PAPER = '#f4f2ec', ON_ACCENT = '#ffffff';
  const sans = 'Onest, "Segoe UI", sans-serif';

  g.fillStyle = PAPER;
  g.fillRect(0, 0, W, H);

  // header
  g.fillStyle = ACCENT;
  roundRect(g, 48, 44, 34, 34, 9);
  g.fill();
  g.fillStyle = ON_ACCENT;
  g.font = `700 17px ${sans}`;
  g.fillText('1k', 57, 67);
  g.fillStyle = INK;
  g.font = `700 24px ${sans}`;
  g.fillText('1000 Customers Before You Ship', 94, 69);
  g.fillStyle = FAINT;
  g.font = `400 15px ${sans}`;
  g.fillText(
    mode === 'demo' ? 'Simulated demand read · offline demo panel' : 'Simulated demand read · Nexus Auto on Fireworks',
    94, 92,
  );

  // pitch line (what was tested) — the card is useless without it when reposted
  const lines = shareText.split('\n');
  const verdict = (lines.find((l) => l.startsWith('Verdict:')) || '').replace('Verdict: ', '');
  const pitch = (lines.find((l) => l.startsWith('Pitch:')) || '').replace('Pitch: ', '') || meta.pitch || '';
  if (pitch) {
    g.fillStyle = MUTED;
    g.font = `400 17px ${sans}`;
    g.fillText(fit(g, `Tested: ${pitch}`, W - 96), 48, 128);
  }

  // verdict
  g.fillStyle = INK;
  g.font = `600 34px ${sans}`;
  wrap(g, verdict || '—', 48, 180, W - 96, 44, 3);

  // stat strip: one container split by rules
  const topObj = stats.objections[0];
  const best = stats.bySegment.find((s) => s.n >= 5) || stats.bySegment[0];
  const cells = [
    { label: 'Would sign up', value: `${stats.conversionPct}%`, sub: `${stats.buys} of ${stats.total} buyers` },
    { label: 'Median would pay', value: `$${stats.price.median} USD/mo`, sub: `${stats.payingPct}% named a price` },
    { label: 'Price sweet spot', value: `$${stats.price.sweetSpot} USD/mo`, sub: 'median, rounded' },
    { label: 'Top objection', value: topObj ? topObj.label : 'None', sub: topObj ? `${topObj.count} buyers` : '' },
    { label: 'Best segment', value: best ? best.label : '—', sub: best ? `${best.pct}% would sign up` : '' },
  ];
  const x0 = 48, y0 = 340, stripH = 138, cw = (W - 96) / cells.length;
  g.fillStyle = SURFACE;
  roundRect(g, x0, y0, W - 96, stripH, 18);
  g.fill();
  cells.forEach((cell, i) => {
    const x = x0 + i * cw;
    if (i) {
      g.fillStyle = RULE;
      g.fillRect(x, y0 + 22, 1, stripH - 44);
    }
    g.fillStyle = FAINT;
    g.font = `400 14px ${sans}`;
    g.fillText(cell.label, x + 20, y0 + 36);
    g.fillStyle = INK;
    g.font = `500 ${cell.value.length > 12 ? 20 : 28}px ${sans}`;
    g.fillText(fit(g, cell.value, cw - 40), x + 20, y0 + 76);
    g.fillStyle = MUTED;
    g.font = `400 14px ${sans}`;
    g.fillText(fit(g, cell.sub, cw - 40), x + 20, y0 + 102);
  });

  // footer
  g.fillStyle = RULE;
  g.fillRect(48, H - 74, W - 96, 1);
  g.fillStyle = FAINT;
  g.font = `400 15px ${sans}`;
  const total = stats.total || 1000;
  const seedPart = meta.seed != null ? `, seed ${meta.seed}` : '';
  g.fillText(
    fit(g, `A simulated panel, not real customers. ${total} buyers${meta.stopped ? ' (stopped early)' : ''}${seedPart}, demand read in about a minute`, W - 96 - 280),
    48, H - 40,
  );
  g.textAlign = 'right';
  g.fillText(meta.host || location.host || '1000-customers.tito81.workers.dev', W - 48, H - 40);
  g.textAlign = 'left';

  return c;
}

function downloadCard(c) {
  c.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `demand-read-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
}

function fit(g, text, max) {
  let s = String(text ?? '');
  if (g.measureText(s).width <= max) return s;
  while (s.length > 1 && g.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}

function wrap(g, text, x, y, maxW, lineH, maxLines) {
  const words = String(text).split(' ');
  let line = '', lines = 0;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxW && line) {
      g.fillText(line, x, y + lines * lineH);
      lines++;
      line = w;
      if (lines === maxLines - 1) {
        g.fillText(fit(g, `${line} …`, maxW), x, y + lines * lineH);
        return;
      }
    } else {
      line = test;
    }
  }
  if (line) g.fillText(fit(g, line, maxW), x, y + lines * lineH);
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
