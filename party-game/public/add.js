import { $, el, say, api, store, TYPE_NAMES } from './common.js';
import { questionForm } from './form.js';
import * as outbox from './outbox.js';

const link = new URLSearchParams(location.search).get('k');
if (link) store.set('friendKey', link);
navigator.serviceWorker?.register('/sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});

const app = $('#app'), formBox = el('div'), listBox = el('div'), net = el('p.muted', { role: 'status' }), total = el('p', { role: 'status', style: 'font-size:1.3rem;font-weight:800' });
let blocked = false;
const admin = () => !!store.get('admin');

function draw() {
  if (!store.get('friendKey') && !admin()) return askKey();
  if (!store.get('byName')) return askName();
  app.replaceChildren(el('div.sadu'), el('div.wrap', {}, el('div.row.between', {}, el('h1', {}, 'Add a question'), admin() && el('a.btn.plain', { href: '/admin' }, 'Back end')),
    el('div.row.between', {}, el('span', {}, 'Signed in as ', el('strong', { dir: 'auto' }, store.get('byName'))), el('button.plain', { onclick() { if (confirm('Change name? Anything you have typed but not saved will be lost.')) askName(store.get('byName')); } }, 'Change name')), total, net, formBox, listBox));
  newForm(); sync();
}
// Everyone signs in with a name, so each question shows who asked it. Works offline too.
function askName(old = '') {
  const i = el('input', { id: 'who', dir: 'auto', maxLength: 40, value: old, autocomplete: 'name' }), err = el('p.err', { role: 'alert' });
  app.replaceChildren(el('div.sadu'), el('div.wrap', {}, el('form.card', { onsubmit(e) {
    e.preventDefault();
    const v = i.value.trim();
    if (!v) { err.textContent = 'Type your name first.'; return; }
    store.set('byName', v); draw();
  } }, el('h1', {}, 'Sign in to add questions'), el('label', { htmlFor: 'who' }, 'Your name'), i, el('p.muted', {}, 'Only the organiser sees who added each question. It is not shown in the game.'), err, el('button.main', {}, 'Sign in'))));
  i.focus();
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
  formBox.replaceChildren(questionForm({ by: store.get('byName') || '', askName: false, saveLabel: 'Save question', async onSave(q) {
    await outbox.put({ ...q, savedAt: Date.now() });
    newForm('Saved. Add the next one.'); scrollTo({ top: 0, behavior: 'smooth' }); sync();
  } }));
  if (note) formBox.prepend(el('p.card.pop', { role: 'status', style: 'margin-bottom:12px;font-weight:700' }, note));
}
// The total comes from the site, so it is right on any phone. Offline, show the last one we knew.
async function drawTotal() {
  const by = store.get('byName') || '', mark = 'count:' + by;
  const show = async () => {
    const n = +(store.get(mark) || 0), waiting = (await outbox.all()).filter((x) => !x.sentAt && x.edit !== 'sent' && x.by === by).length;
    total.textContent = `You have added ${n} question${n === 1 ? '' : 's'}${waiting ? `, and ${waiting} waiting to send` : ''}`;
  };
  await show();
  try { store.set(mark, String((await api('GET', 'my-count?by=' + encodeURIComponent(by))).count)); await show(); } catch { /* offline: keep the last total */ }
}
async function edit(x, button) {
  let q = x;
  if (x.sentAt) {
    button.disabled = true; button.textContent = 'Opening…';
    try { q = (await api('GET', 'questions/' + x.id)).question; }
    catch (e) { button.disabled = false; button.textContent = 'Edit'; return alert(e.offline ? 'Connect to the internet to edit a question you have already sent.' : e.message); }
  }
  formBox.replaceChildren(el('h2', { style: 'font-size:1.3rem;margin-bottom:12px' }, 'Edit your question'), questionForm({ q, by: q.by, askName: false, saveLabel: 'Save changes', onCancel: () => newForm(), async onSave(n) {
    const cur = await outbox.get(x.id);
    await outbox.put({ ...n, edit: !cur || cur.sentAt || cur.edit === 'sent' ? 'sent' : 'unsent', savedAt: Date.now(), addedAt: outbox.added(cur || x) });
    newForm('Changes saved.'); scrollTo({ top: 0, behavior: 'smooth' }); sync();
  } }));
  scrollTo({ top: 0, behavior: 'smooth' });
}
async function drawList(id, p) {
  const items = (await outbox.all()).sort((a, b) => outbox.added(b) - outbox.added(a));
  const waiting = items.filter((x) => !x.sentAt).length;
  if (!blocked) net.textContent = !navigator.onLine ? outbox.limited ? 'You are offline. Keep this page open until your questions are sent.' : 'You are offline. Questions are saved on this device and sent when you open this page with internet.'
    : waiting ? `Sending ${waiting}…` : outbox.limited ? 'This phone cannot save photos or videos without internet. Stay online until you see “Sent”.'
    : 'Works without internet too. Questions wait on this device until you are back online.';
  if (!items.length) return listBox.replaceChildren();
  listBox.replaceChildren(el('div.card', {}, el('h2', { style: 'font-size:1.2rem' }, 'Your questions on this device'), items.map((x) => el('div.row.between', {},
    el('div', { style: 'flex:1 1 60%;min-width:0;overflow-wrap:anywhere' }, say('div', x.text), el('div.muted', {}, TYPE_NAMES[x.type])),
    x.problem ? el('span', {}, x.problem) : el('strong', {}, x.sentAt ? 'Sent ✓' : x.id === id ? `Sending ${Math.round(p * 100)}%` : x.edit === 'sent' ? 'Change waiting for internet' : 'Waiting for internet'),
    el('button.plain', { onclick() { edit(x, this); } }, 'Edit'),
    !x.sentAt && (x.edit !== 'sent' || x.problem) && el('button.plain', { 'aria-label': 'Delete this unsent question', async onclick() { if (confirm('Delete this question? It has not been sent yet.')) { await outbox.remove(x.id); drawList(); } } }, 'Delete')))));
}
async function sync() {
  await drawList();
  if (blocked) return;
  drawTotal();
  try { await outbox.flush(drawList); } catch (e) {
    if (e.status === 401) {
      if (admin()) { store.set('admin', null); if (store.get('friendKey')) return sync(); }
      blocked = true; store.set('friendKey', null);
      askKey('This link no longer works. Ask for a new one. Your unsent questions are safe on this device.');
    }
  }
  drawList(); drawTotal();
}
addEventListener('online', sync); addEventListener('offline', () => drawList());
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
setInterval(() => { if (!document.hidden && navigator.onLine) outbox.all().then((l) => l.some((x) => !x.sentAt && !x.problem) && sync()); }, 20000);
draw();
