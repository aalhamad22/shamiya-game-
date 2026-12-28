// Questions wait here, on the device, until there is internet.
import { api } from './common.js';
const CHUNK = 3e6;
let dbp;
const open = () => (dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('outbox', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
async function tx(mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction('q', mode), r = fn(t.objectStore('q'));
    t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error);
  });
}
export const put = (x) => tx('readwrite', (s) => s.put(x));
export const all = () => tx('readonly', (s) => s.getAll());
export const remove = (id) => tx('readwrite', (s) => s.delete(id));

export async function send({ file, ...q }, onProgress = () => {}) {
  if (file) {
    const n = Math.ceil(file.bytes.byteLength / CHUNK);
    for (let i = file.sent || 0; i < n; i++) {
      onProgress(i / n);
      await api('PUT', `media/${q.media.id}/${i}`, file.bytes.slice(i * CHUNK, (i + 1) * CHUNK), { timeout: 120000 });
    }
    q.media = { ...q.media, chunks: n };
  }
  await api('POST', 'questions', q);
}
let busy = null;
export function flush(onChange) {
  return (busy ||= (async () => {
    try {
      for (const { sentAt, problem, ...item } of (await all()).sort((a, b) => a.savedAt - b.savedAt)) {
        if (sentAt) continue;
        try {
          await send(item, (p) => onChange?.(item.id, p));
          // Keep a light record without the photo or video, so people see what they sent.
          await put({ id: item.id, type: item.type, text: item.text, savedAt: item.savedAt, sentAt: Date.now() });
        } catch (e) {
          if (e.offline || e.status === 401 || e.status >= 500) throw e;
          await put({ ...item, problem: e.message });
        }
        await onChange?.();
      }
    } finally { busy = null; }
  })());
}
