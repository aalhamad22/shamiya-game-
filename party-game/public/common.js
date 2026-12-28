export const $ = (s, r = document) => r.querySelector(s);
// el('button.main', {onclick}, 'text', child) - text is always set safely, never as HTML.
export function el(spec, props = {}, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const n = document.createElement(tag || 'div');
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) n[k] = v; else if (k in n && k !== 'list') n[k] = v; else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}
export const say = (spec, text, props = {}) => el(spec, { dir: 'auto', ...props }, text);
export const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
export async function api(method, path, body, { headers = {}, timeout = 15000 } = {}) {
  const h = { ...headers };
  const admin = store.get('admin'), key = store.get('friendKey');
  if (admin) h['x-admin'] = admin;
  if (key) h['x-key'] = key;
  const raw = body instanceof ArrayBuffer;
  let r;
  try {
    r = await fetch('/api/' + path, { method, headers: h, body: body === undefined ? undefined : raw ? body : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  } catch { throw Object.assign(new Error('No internet connection.'), { offline: true }); }
  if (r.ok && r.headers.get('content-type') === 'application/octet-stream') return r.arrayBuffer();
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Try again.'), { status: r.status });
  return d;
}
const cache = new Map();
export function mediaUrl(m) {
  if (!cache.has(m.id)) {
    cache.set(m.id, (async () => {
      const parts = [];
      for (let i = 0; i < m.chunks; i++) parts.push(await api('GET', `media/${m.id}/${i}`, undefined, { timeout: 60000 }));
      return URL.createObjectURL(new Blob(parts, { type: m.mime === 'video/quicktime' ? 'video/mp4' : m.mime }));
    })().catch((e) => { cache.delete(m.id); throw e; }));
  }
  return cache.get(m.id);
}
const shapes = ['M12 2 23 22H1z', 'M12 1 23 12 12 23 1 12z', 'M3 3h18v18H3z', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 'M9 2h6v7h7v6h-7v7H9v-7H2V9h7z', 'M1 2h22L12 22z'];
export function shape(i) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', shapes[i]); p.setAttribute('fill', 'currentColor'); s.append(p); return s;
}
export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export const TYPE_NAMES = { choice: 'Multiple choice', tf: 'True or false', sort: 'Sort in order' };
