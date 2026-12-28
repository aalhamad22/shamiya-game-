// Questions wait here, on the device, until there is internet.
import { api, store } from './common.js';
const CHUNK = 3e6;
let dbp;
const open = () => (dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('outbox', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
// Some phones block that storage (iPhone Lockdown Mode, some private tabs). There, keep questions in simple
// storage instead, and photos or videos in memory, which lasts only while the page is open.
export let limited = false;
const memory = new Map();
const plain = {
  save() { store.set('outbox', JSON.stringify([...memory.values()].filter((x) => !x.file))); },
  load() { try { for (const x of JSON.parse(store.get('outbox') || '[]')) memory.set(x.id, x); } catch { /* start empty */ } },
  put(x) { memory.set(x.id, x); this.save(); },
  delete(id) { memory.delete(id); this.save(); },
  get: (id) => ({ result: memory.get(id) }),
  getAll: () => ({ result: [...memory.values()] }),
};
async function tx(mode, fn) {
  let db;
  if (!limited) try { db = await open(); } catch { limited = true; plain.load(); }
  if (limited) return fn(plain)?.result;
  return new Promise((ok, no) => {
    const t = db.transaction('q', mode), r = fn(t.objectStore('q'));
    t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error);
  });
}
export const put = (x) => tx('readwrite', (s) => s.put(x));
export const all = () => tx('readonly', (s) => s.getAll());
// Editing changes savedAt but keeps the question's place in the queue.
export const added = (x) => x.addedAt || x.savedAt;
export const get = (id) => tx('readonly', (s) => s.get(id));
export const remove = (id) => tx('readwrite', (s) => s.delete(id));

// edit: 'sent' changes a question the site already has; 'unsent' changes one that may or may not have arrived.
export async function send({ file, edit, savedAt, addedAt, ...q }, onProgress = () => {}) {
  if (file) {
    const n = Math.ceil(file.bytes.byteLength / CHUNK);
    for (let i = file.sent || 0; i < n; i++) {
      onProgress(i / n);
      await api('PUT', `media/${q.media.id}/${i}`, file.bytes.slice(i * CHUNK, (i + 1) * CHUNK), { timeout: 120000 });
    }
    q.media = { ...q.media, chunks: n };
  }
  if (edit !== 'sent') await api('POST', 'questions', q);
  if (edit) await api('PUT', 'questions/' + q.id, q);
}
let busy = null;
export function flush(onChange) {
  return (busy ||= (async () => {
    try {
      for (const { sentAt, problem, ...item } of (await all()).sort((a, b) => added(a) - added(b))) {
        if (sentAt) continue;
        try {
          await send(item, (p) => onChange?.(item.id, p));
          // Keep a light record without the photo or video, so people see what they sent.
          // If it was changed again while sending, leave the newer version to go next.
          if ((await get(item.id))?.savedAt !== item.savedAt) continue;
          await put({ id: item.id, type: item.type, text: item.text, savedAt: item.savedAt, addedAt: added(item), sentAt: Date.now() });
        } catch (e) {
          if (e.offline || e.status === 401 || e.status >= 500) throw e;
          if ((await get(item.id))?.savedAt !== item.savedAt) continue;
          await put({ ...item, problem: e.message });
        }
        await onChange?.();
      }
    } finally { busy = null; }
  })());
}
