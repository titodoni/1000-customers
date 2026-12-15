'use strict';
// Shareable 1200x630 result card, rendered client-side on canvas.

function renderCard(stats, shareText, mode) {
  const W = 1200, H = 630;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');

  // background
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0b0c10');
  bg.addColorStop(1, '#17141a');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.85, -80, 0, W * 0.85, -80, 500);
  glow.addColorStop(0, 'rgba(255,107,44,0.25)');
  glow.addColorStop(1, 'rgba(255,107,44,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  const mono = "'SF Mono','Cascadia Code',Menlo,Consolas,monospace";
  const sans = "system-ui,'Segoe UI',Roboto,sans-serif";

  // header
  g.fillStyle = '#ff6b2c';
  g.font = `700 30px ${mono}`;
  g.fillText('1k', 48, 78);
  g.strokeStyle = '#ff6b2c';
  g.lineWidth = 2;
  g.strokeRect(40, 46, 66, 44);
  g.fillStyle = '#e8eaf0';
  g.font = `800 34px ${sans}`;
  g.fillText('1000 Customers Before You Ship', 126, 80);
  g.fillStyle = '#8b90a0';
  g.font = `400 21px ${sans}`;
  g.fillText(mode === 'demo' ? 'Simulated demand read · offline demo' : 'Simulated demand read · Nexus Auto on Fireworks', 126, 112);

  // verdict block
  const verdict = (shareText.split('\n').find((l) => l.startsWith('Verdict:')) || '').replace('Verdict: ', '');
  g.fillStyle = '#ffb02c';
  g.font = `700 19px ${mono}`;
  g.fillText('VERDICT', 48, 180);
  g.fillStyle = '#ffffff';
  g.font = `800 44px ${sans}`;
  wrap(g, verdict || '—', 48, 232, W - 96, 54, 2);

  // stat tiles
  const topObj = stats.objections[0];
  const best = stats.bySegment.find((s) => s.n >= 5) || stats.bySegment[0];
  const tiles = [
    { label: 'WOULD BUY', value: `${stats.conversionPct}%`, sub: `${stats.total} buyers` },
    { label: 'PRICE SWEET SPOT', value: `$${stats.price.sweetSpot}/mo`, sub: `${stats.price.payingShare}% would pay` },
    { label: 'TOP OBJECTION', value: cap(topObj ? topObj.tag : 'none'), sub: topObj ? `${topObj.count} buyers` : '' },
    { label: 'BEST SEGMENT', value: best ? best.label : '—', sub: best ? `${best.pct}% buy` : '' },
  ];
  const tw = (W - 96 - 3 * 24) / 4;
  tiles.forEach((t, i) => {
    const x = 48 + i * (tw + 24);
    const y = 330;
    g.fillStyle = '#14161d';
    roundRect(g, x, y, tw, 150, 16);
    g.fill();
    g.strokeStyle = '#262a35';
    g.lineWidth = 1.5;
    roundRect(g, x, y, tw, 150, 16);
    g.stroke();
    g.fillStyle = '#8b90a0';
    g.font = `700 15px ${mono}`;
    g.fillText(t.label, x + 20, y + 34);
    g.fillStyle = '#ff6b2c';
    g.font = `800 34px ${sans}`;
    const vw = g.measureText(t.value).width;
    g.fillText(t.value, x + 20 + Math.max(0, (tw - 40 - vw) / 2), y + 92);
    g.fillStyle = '#8b90a0';
    g.font = `400 17px ${sans}`;
    const sw = g.measureText(t.sub).width;
    g.fillText(t.sub, x + 20 + Math.max(0, (tw - 40 - sw) / 2), y + 126);
  });

  // footer
  g.fillStyle = '#8b90a0';
  g.font = `400 18px ${sans}`;
  g.fillText('1000 parallel buyer agents · open-weight inference · demand map in under a minute', 48, H - 40);

  // download
  c.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `1000-customers-verdict-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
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
      if (lines === maxLines - 1 && words.indexOf(w) < words.length - 1) {
        // last allowed line: truncate
        while (g.measureText(line + '…').width > maxW && line.length > 1) line = line.slice(0, -1);
        g.fillText(line + '…', x, y + lines * lineH);
        return;
      }
    } else {
      line = test;
    }
  }
  if (line) g.fillText(line, x, y + lines * lineH);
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

function cap(s) { return String(s).charAt(0).toUpperCase() + String(s).slice(1); }
