import { $, el, say, api, store, TYPE_NAMES } from './common.js';
import { questionForm } from './form.js';
import * as outbox from './outbox.js';

const link = new URLSearchParams(location.search).get('k');
if (link) store.set('friendKey', link);
navigator.serviceWorker?.register('/sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});

const app = $('#app'), formBox = el('div'), listBox = el('div'), net = el('p.muted', { role: 'status' });
let blocked = false;
const admin = () => !!store.get('admin');

function draw() {
  if (!store.get('friendKey') && !admin()) return askKey();
  app.replaceChildren(el('div.sadu'), el('div.wrap', {}, el('div.row.between', {}, el('h1', {}, 'Add a question'), admin() && el('a.btn.plain', { href: '/admin' }, 'Back end')), net, formBox, listBox));
  newForm(); sync();
}
function askKey(msg = '') {
  const i = el('input', { id: 'k', autocomplete: 'off', autocapitalize: 'none' });
  app.replaceChildren(el('div.sadu'), el('div.wrap', {}, el('form.card', { onsubmit(e) {
    e.preventDefault();
    const v = i.value.trim(); if (!v) return;
    store.set('friendKey', v.includes('k=') ? v.split('k=')[1].split('&')[0] : v); blocked = false; draw();
  } }, el('h1', {}, 'Add a question'), el('label', { htmlFor: 'k' }, 'Paste the link you were sent'), i, el('p.err', {}, msg), el('button.main', {}, 'Continue')), listBox));
  drawList();
}
function newForm(note) {
  formBox.replaceChildren(questionForm({ by: store.get('byName') || '', saveLabel: 'Save question', async onSave(q) {
    store.set('byName', q.by);
    await outbox.put({ ...q, savedAt: Date.now() });
    newForm(true); scrollTo({ top: 0, behavior: 'smooth' }); sync();
  } }));
  if (note) formBox.prepend(el('p.card.pop', { role: 'status', style: 'margin-bottom:12px;font-weight:700' }, 'Saved. Add the next one.'));
}
async function drawList(id, p) {
  const items = (await outbox.all()).sort((a, b) => b.savedAt - a.savedAt);
  const waiting = items.filter((x) => !x.sentAt).length;
  if (!blocked) net.textContent = !navigator.onLine ? 'You are offline. Questions are saved on this device and sent when you open this page with internet.'
    : waiting ? `Sending ${waiting}…` : 'Works without internet too. Questions wait on this device until you are back online.';
  if (!items.length) return listBox.replaceChildren();
  listBox.replaceChildren(el('div.card', {}, el('h2', { style: 'font-size:1.2rem' }, 'Added on this device'), items.map((x) => el('div.row.between', {},
    el('div', { style: 'flex:1 1 60%;min-width:0;overflow-wrap:anywhere' }, say('div', x.text), el('div.muted', {}, TYPE_NAMES[x.type])),
    x.problem ? el('span', {}, x.problem) : el('strong', {}, x.sentAt ? 'Sent ✓' : x.id === id ? `Sending ${Math.round(p * 100)}%` : 'Waiting for internet'),
    !x.sentAt && el('button.plain', { 'aria-label': 'Delete this unsent question', async onclick() { if (confirm('Delete this question? It has not been sent yet.')) { await outbox.remove(x.id); drawList(); } } }, 'Delete')))));
}
async function sync() {
  await drawList();
  if (blocked) return;
  try { await outbox.flush(drawList); } catch (e) {
    if (e.status === 401) {
      if (admin()) { store.set('admin', null); if (store.get('friendKey')) return sync(); }
      blocked = true; store.set('friendKey', null);
      askKey('This link no longer works. Ask for a new one. Your unsent questions are safe on this device.');
    }
  }
  drawList();
}
addEventListener('online', sync); addEventListener('offline', () => drawList());
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
setInterval(() => { if (!document.hidden && navigator.onLine) outbox.all().then((l) => l.some((x) => !x.sentAt && !x.problem) && sync()); }, 20000);
draw();
