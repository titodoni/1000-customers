// Turn a landing page URL into plain pitch text.
// Hardened against SSRF: only public http(s) HTML pages, no loopback/private/link-local
// targets, redirects re-validated per hop, response stream capped in bytes.

const MAX_BYTES = 500_000;
const MAX_REDIRECTS = 4;
const BLOCKED_HOST =
  /^(localhost|.+\.localhost|.+\.local|.+\.internal|metadata\.google\.internal|instance-data|0\.0\.0\.0)$/i;

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

export function isIpLiteral(host) {
  const h = String(host || '').replace(/^\[|\]$/g, '');
  return IPV4_RE.test(h) || h.includes(':');
}

export function isPrivateAddress(addr) {
  let ip = String(addr || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  // IPv4-mapped IPv6 (::ffff:127.0.0.1)
  const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) ip = mapped[1];

  if (IPV4_RE.test(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true; // this-host, private, loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true; // private
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (ip.includes(':')) {
    if (ip === '::' || ip === '::1') return true; // unspecified, loopback
    if (/^f[cd]/.test(ip)) return true; // unique local fc00::/7
    if (/^fe[89ab]/.test(ip)) return true; // link-local fe80::/10
    if (ip.startsWith('::ffff:')) return true; // any other v4-mapped form: be conservative
    return false;
  }
  return false;
}

function validateTarget(u) {
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) URLs are supported');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new Error('Invalid URL');
  if (BLOCKED_HOST.test(host)) throw new Error('That host is not allowed');
  if (isIpLiteral(host) && isPrivateAddress(host)) throw new Error('That address is not allowed');
}

async function readCapped(res) {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    return text.slice(0, MAX_BYTES);
  }
  const chunks = [];
  let bytes = 0;
  while (bytes < MAX_BYTES) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    bytes += value.length;
  }
  try { await reader.cancel(); } catch { /* already done */ }
  const buf = new Uint8Array(Math.min(bytes, MAX_BYTES));
  let off = 0;
  for (const c of chunks) {
    if (off >= buf.length) break;
    const take = Math.min(c.length, buf.length - off);
    buf.set(c.subarray(0, take), off);
    off += take;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

// lookup: optional async (hostname) => [ip, ...] so the Node host can resolve DNS
// and block hostnames that resolve to private addresses (DNS rebinding).
export async function fetchPitch(url, timeoutMs = 8000, { lookup } = {}) {
  let current;
  try {
    current = new URL(url);
  } catch {
    throw new Error('Invalid URL');
  }
  const signal = AbortSignal.timeout(timeoutMs);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    validateTarget(current);
    if (typeof lookup === 'function' && !isIpLiteral(current.hostname)) {
      let addrs = [];
      try {
        addrs = await lookup(current.hostname.replace(/^\[|\]$/g, ''));
      } catch {
        throw new Error('Could not resolve that host');
      }
      if (!addrs.length || addrs.some(isPrivateAddress)) throw new Error('That address is not allowed');
    }

    const res = await fetch(current, {
      signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) 1000CustomersBot/1.0',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'manual',
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`Page returned ${res.status}`);
      try { current = new URL(loc, current); } catch { throw new Error('Invalid redirect'); }
      continue;
    }
    if (!res.ok) throw new Error(`Page returned ${res.status}`);

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct && !/text\/html|application\/xhtml|text\/plain/.test(ct)) {
      throw new Error('That URL is not an HTML page');
    }
    const html = await readCapped(res);
    const text = htmlToText(html);
    if (!text || text.length < 60) throw new Error('Page had no readable text (JS-only site?)');
    return text.slice(0, 3500);
  }
  throw new Error('Too many redirects');
}

export function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|section|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 1)
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    // strip control chars (binary junk that slipped through)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
}
