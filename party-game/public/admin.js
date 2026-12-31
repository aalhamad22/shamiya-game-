import { $, el, say, api, store, TYPE_NAMES, mediaUrl } from './common.js';
import { questionForm } from './form.js';
import { send } from './outbox.js';

const app = $('#app');
let qs = [], key = '', filter = 'all', person = '*', editing = null, msg = '';
const guard = (e) => { if (e.status === 401) { store.set('admin', null); login(e.message); } else { msg = e.message; draw(); } };

function login(note = '') {
  const p = el('input', { id: 'pw', type: 'password', autocomplete: 'current-password' }), err = el('p.err', { role: 'alert' }, note);
  app.replaceChildren(el('div.sadu'), el('div.wrap', { style: 'max-width:420px' }, el('form.card', { async onsubmit(e) {
    e.preventDefault();
    try { store.set('admin', (await api('POST', 'login', { password: p.value })).token); const to = new URLSearchParams(location.search).get('to'); if (to === 'host') location.href = '/host'; else load(); } catch (x) { err.textContent = x.message; }
  } }, el('h1', {}, 'Back end'), el('label', { htmlFor: 'pw' }, 'Password'), p, err, el('button.main', {}, 'Sign in'))));
}
async function load() {
  if (!store.get('admin')) return login();
  try { [{ questions: qs }, { key }] = await Promise.all([api('GET', 'questions'), api('GET', 'friend-key')]); draw(); } catch (e) { guard(e); }
}
const save = async (q) => { await send(q); editing = null; msg = ''; await load(); };
// Every answer, with the right one ticked, so mistakes are easy to spot.
function answerList(q) {
  return el('ul.answers-list', {}, q.options.map((o, i) => el('li', { className: q.type !== 'sort' && i === q.correct ? 'right' : '' }, el('span', {}, q.type === 'sort' ? `${i + 1}.` : i === q.correct ? '✅' : '▫️'), say('span', o))));
}
// Mark a question and say what is wrong. Saves by itself.
function fixBox(q) {
  const box = el('div.field'), state = el('span.muted', { role: 'status' });
  let timer;
  const push = async () => {
    clearTimeout(timer); state.textContent = 'Saving…';
    try { await api('POST', 'fix', { id: q.id, fix: q.fix || null }); state.textContent = 'Saved ✓'; } catch (e) { state.textContent = 'Not saved. ' + e.message; if (e.status === 401) guard(e); }
    const b = $('#f-fix'); if (b) b.textContent = `Needs a fix ${qs.filter((x) => x.fix && (person === '*' || who(x) === person)).length}`;
  };
  const paint = (focus) => {
    const t = q.fix && el('textarea', { rows: 2, dir: 'auto', maxLength: 500, value: q.fix.note, placeholder: 'What should change? For example: the right answer is Ali', 'aria-label': 'What should change',
      oninput() { q.fix.note = this.value; state.textContent = ''; clearTimeout(timer); timer = setTimeout(push, 700); }, onblur() { if (timer && !state.textContent) push(); } });
    box.replaceChildren(...[el('button', { className: q.fix ? 'main' : 'plain', style: 'justify-self:start', 'aria-pressed': String(!!q.fix), onclick() { q.fix = q.fix ? undefined : { note: '' }; paint(true); push(); } }, q.fix ? '⚠️ Needs a fix (tap to clear)' : 'Needs a fix'), t, state].filter(Boolean));
    if (focus && t) t.focus();
  };
  paint();
  return box;
}
function item(q) {
  const m = q.media && el('div', { style: 'min-width:0' }, el('button.plain', { onclick() {
    this.disabled = true; this.textContent = 'Loading…';
    mediaUrl(q.media).then((src) => this.replaceWith(q.media.kind === 'image' ? el('img.preview', { src, alt: 'Attached photo' }) : el('video.preview', { src, controls: true, playsInline: true })), (e) => { this.textContent = e.message; });
  } }, q.media.kind === 'image' ? 'Show photo' : 'Show video'));
  return el('article.card', {},
    el('div', {}, say('h3', q.text), el('p.muted', {}, [TYPE_NAMES[q.type], `${q.seconds}s`, q.by && `by ${q.by}`, q.playedAt && 'played', q.status === 'pending' && q.edited && 'changed by the friend'].filter(Boolean).join(' · '))), m,
    answerList(q), q.story && say('p.muted', q.story),
    el('div.row', {}, q.status === 'pending' && el('button.main', { onclick() { this.disabled = true; save(q).catch(guard); } }, 'Approve'),
      el('button.plain', { onclick() { editing = q; draw(); scrollTo(0, 0); } }, 'Edit'),
      el('button.plain', { async onclick() { if (!confirm('Delete this question for good?')) return; this.disabled = true; try { await api('DELETE', 'questions/' + q.id); load(); } catch (e) { guard(e); } } }, 'Delete')), fixBox(q));
}
// How many questions each person has added, most first. "Sara" and "sara " count as one person.
const who = (q) => (q.by || '').trim().replace(/\s+/g, ' ').toLowerCase();
function tally() {
  const m = new Map();
  for (const q of qs) {
    const k = who(q), t = m.get(k) || { key: k, name: q.by || 'No name', n: 0 };
    t.n++; m.set(k, t);
  }
  return [...m.values()].sort((a, b) => b.n - a.n);
}
// Questions and answers as a plain message, ready for WhatsApp.
function asText(list) {
  return list.map((q, i) => [
    `${i + 1}. ${q.text}${q.media ? ` [${q.media.kind === 'image' ? 'photo' : 'video'}]` : ''}`,
    ...(q.type === 'sort' ? ['Right order:', ...q.options.map((o, n) => `   ${n + 1}) ${o}`)] : q.options.map((o, n) => `${n === q.correct ? '✅' : '▫️'} ${o}`)),
    q.story && `Story: ${q.story}`,
  ].filter(Boolean).join('\n')).join('\n\n');
}
async function shareText(button, text) {
  if (navigator.share) {
    try { return await navigator.share({ text }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied. Paste it in WhatsApp'; }
  catch { msg = 'Could not copy. Try again.'; draw(); }
}
function draw() {
  const people = tally();
  if (!people.some((p) => p.key === person)) person = '*';
  const mine = person === '*' ? qs : qs.filter((q) => who(q) === person);
  const pending = mine.filter((q) => q.status === 'pending');
  const ready = mine.filter((q) => q.status === 'approved' && !q.playedAt), played = mine.filter((q) => q.status === 'approved' && q.playedAt);
  const fix = mine.filter((q) => q.fix);
  const lists = { fix, all: mine, pending, ready, played };
  const url = `${location.origin}/add?k=${key}`;
  app.replaceChildren(el('div.sadu'), el('div.wrap', {},
    el('div.row.between', {}, el('h1', {}, 'Back end'), el('div.row', {}, el('a.btn', { href: '/host' }, 'Start a game'), el('button.plain', { onclick() { store.set('admin', null); login(); } }, 'Sign out'))),
    el('p.err', { role: 'alert' }, msg),
    editing ? questionForm({ q: editing === 'new' ? null : editing, by: store.get('byName') || '', saveLabel: editing.status === 'pending' ? 'Save and approve' : 'Save question', onSave: save, onCancel() { editing = null; draw(); } })
      : el('button.main', { onclick() { editing = 'new'; draw(); } }, 'Add a question'),
    el('section.card', {}, el('h2', { style: 'font-size:1.2rem' }, 'Let friends add questions'),
      el('p.muted', {}, 'Anyone with this link can add questions, but cannot see any. Theirs wait here for your approval.'),
      el('input', { readOnly: true, value: url, 'aria-label': 'Link for friends', onfocus() { this.select(); } }),
      el('div.row', {}, el('button', { async onclick() {
        if (navigator.share) return navigator.share({ title: 'Add a question to our game', url }).catch(() => {});
        await navigator.clipboard.writeText(url); this.textContent = 'Copied';
      } }, navigator.share ? 'Share link' : 'Copy link'),
      el('a.btn.plain', { href: '/add' }, 'Open the offline page'),
      el('button.plain', { async onclick() { if (!confirm('Make a new link? The old one stops working for everyone.')) return; try { ({ key } = await api('POST', 'friend-key', {})); draw(); } catch (e) { guard(e); } } }, 'Replace link'))),
    qs.length > 0 && el('section.card', {}, el('h2', { style: 'font-size:1.2rem' }, 'Questions added by each friend'),
      people.map((t) => el('div.row.between', {}, say('span', t.name), el('strong', {}, String(t.n))))),
    qs.length > 0 && el('div.field', {}, el('label', { htmlFor: 'person' }, 'Show questions from'),
      el('select', { id: 'person', onchange() { person = this.value; draw(); $('#person').focus(); } }, el('option', { value: '*', selected: person === '*' }, `Everyone (${qs.length})`),
        people.map((p) => el('option', { value: p.key, selected: p.key === person }, `${p.name} (${p.n})`)))),
    el('div.row', { role: 'group', 'aria-label': 'Filter questions' }, Object.entries({ all: 'All', pending: 'To approve', ready: 'Ready', played: 'Played', fix: 'Needs a fix' }).map(([k, t]) =>
      el('button', { id: 'f-' + k, className: filter === k ? 'main' : 'plain', 'aria-pressed': String(filter === k), onclick() { filter = k; draw(); } }, `${t} ${lists[k].length}`))),
    filter === 'played' && played.length > 0 && el('button', { async onclick() {
      if (!confirm(`Mark ${played.length} as not played? They can come up in games again. Nothing is deleted.`)) return;
      this.disabled = true;
      try { await api('POST', 'unplay', { ids: played.map((q) => q.id) }); filter = 'ready'; load(); } catch (e) { guard(e); }
    } }, `Mark ${played.length} as not played`),
    person !== '*' && lists[filter].length > 0 && el('button', { onclick() { shareText(this, asText(lists[filter])); } }, `Send these ${lists[filter].length} with answers`),
    lists[filter].length ? lists[filter].map(item) : el('p.muted', {}, 'No questions here yet.')));
}
load();
