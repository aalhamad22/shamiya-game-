import { $, el, say, api, store, mediaUrl, shape } from './common.js';
const app = $('#app');
let code = store.get('hostCode'), v = null, drawn = '', off = 0, timer, raf, auto, busy = false, turn = 0, note = '';
const now = () => Date.now() + off;

if (!store.get('admin')) location.replace('/admin?to=host'); else if (code) poll(); else setup();

function frame(stage, ...controls) {
  cancelAnimationFrame(raf); clearTimeout(auto);
  app.replaceChildren(el('div.screen', {}, el('div.sadu'), el('div.stage', {}, stage), el('div.controls', {}, ...controls,
    el('span.grow', { role: 'status' }, note), el('button.plain', { onclick() { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(); } }, 'Full screen'),
    code && el('button.plain', { onclick() { if (v?.phase === 'end' || confirm('Leave this game?')) { clearTimeout(timer); code = null; v = null; drawn = ''; note = ''; store.set('hostCode', null); setup(); } } }, v?.phase === 'end' ? 'New game' : 'Leave game'))));
}
function setup(msg = '') {
  clearTimeout(timer);
  const count = el('input', { id: 'n', type: 'number', min: 1, max: 100, value: 10 }), mix = el('input', { type: 'checkbox', checked: true, style: 'width:24px;min-height:24px' }), live = el('input', { type: 'checkbox', style: 'width:24px;min-height:24px;flex:none' }), re = el('input', { type: 'checkbox', style: 'width:24px;min-height:24px' });
  const err = el('p.err', { role: 'alert' }, msg), go = el('button', {}, 'Create game');
  frame(el('form', { style: 'margin:auto;display:grid;gap:18px;width:min(100%,420px);font-size:1rem', async onsubmit(e) {
    e.preventDefault(); go.disabled = true; err.textContent = '';
    try { const g = await api('POST', 'games', { count: +count.value, shuffle: mix.checked, replay: re.checked, live: live.checked }); code = g.code; store.set('hostCode', code); preload(g.media); poll(); }
    catch (x) { if (x.status === 401) return signIn(); err.textContent = x.message; go.disabled = false; }
  } }, el('h1.huge', {}, 'New game'), el('div', {}, el('label', { htmlFor: 'n' }, 'How many questions'), count),
  el('label.row', {}, mix, 'Mix the order'), el('label.row', {}, re, 'Include questions already played'),
  el('label', { style: 'display:flex;gap:10px;align-items:center' }, live, 'Show who chose what while others are still answering'), err, go), el('a.btn.plain', { href: '/admin' }, 'Back end'));
}
const signIn = () => { store.set('admin', null); location.replace('/admin?to=host'); };
// Fetch photos and videos in the lobby so nothing loads mid-game.
async function preload(list) {
  let i = 0;
  for (const m of list) { if (v && v.phase !== 'lobby') break; note = `Loading media ${++i} of ${list.length}`; paintNote(); await mediaUrl(m).catch(() => {}); }
  note = ''; paintNote();
}
const paintNote = () => { const n = $('.controls .grow'); if (n) n.textContent = note; };
function take(d, t0) { if (t0) off = d.now - (t0 + Date.now()) / 2; v = d; draw(); }
async function poll() {
  clearTimeout(timer);
  const c = code, was = turn;
  try { const t0 = Date.now(), d = await api('GET', `games/${code}/host`, undefined, { timeout: 8000 }); if (c !== code) return; if (!busy && was === turn) take(d, t0); // an answer from before the last click is out of date
    if (v.next) mediaUrl(v.next).catch(() => {}); if (note === 'Reconnecting…') { note = ''; paintNote(); } }
  catch (e) { if (e.status === 401) return signIn(); if (e.status === 404) { code = null; store.set('hostCode', null); return setup(); } note = 'Reconnecting…'; paintNote(); }
  timer = setTimeout(poll, v?.phase === 'lobby' || v?.phase === 'open' ? 700 : 4000);
}
async function act(action, more = {}) {
  if (busy) return;
  busy = true; turn++; clearTimeout(auto);
  const newQ = (action === 'next' && ['lobby', 'board'].includes(v.phase)) || action === 'skip';
  if (newQ && v.q + 1 < v.total) {
    // React at once, and have the photo ready before the clock starts.
    ready(v.q + 2);
    if (v.next) await Promise.race([mediaUrl(v.next).catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  } else { const g = $('#go'); if (g) g.disabled = true; }
  try { const d = await api('POST', `games/${code}/act`, { action, q: v.q, phase: v.phase, ...more }); busy = false; take(d); }
  catch (e) { busy = false; drawn = ''; draw(); note = e.message; paintNote(); if (e.status === 401) return signIn(); if (action === 'reveal') auto = setTimeout(() => act('reveal'), 1500); }
  poll();
}
const btn = (label, action) => el('button', { id: 'go', onclick: () => act(action) }, label);
addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'ArrowRight') && !e.target.closest('input,button,a')) { e.preventDefault(); $('#go')?.click(); } });

const names = () => v.players.map((p) => el('button', { title: `Remove ${p.name}`, dir: 'auto', onclick() { if (confirm(`Remove ${p.name} from the game?`)) act('kick', { n: p.n }); } }, p.name));
function media(play) {
  const m = v.question.media; if (!m) return null;
  const box = el('div.media', {}, el('p', {}, 'Loading…'));
  mediaUrl(m).then((src) => {
    const bad = () => { box.replaceChildren(el('p.err', {}, 'This file does not play in this browser.')); if (play) play(); };
    if (m.kind === 'image') { box.replaceChildren(el('img', { src, alt: '', onerror: bad })); play?.(); return; }
    const vid = el('video', { src, controls: true, playsInline: true, onerror: bad });
    box.replaceChildren(vid);
    if (play) { vid.onended = () => play(0); vid.play().catch(() => { note = 'Press play on the video'; paintNote(); }); }
  }, () => { box.replaceChildren(el('p.err', {}, 'Could not load the file.')); play?.(); });
  return box;
}
const title = () => say(v.question.text.length > 90 ? 'h1.qtext.long' : 'h1.qtext', v.question.text);
const tile = (o, i, extra = '', ...more) => el(`div.tile.c${i}${extra}`, {}, shape(i), say('span.txt', o), ...more, el('div.picks', { id: 'pick' + i }));
// Photo or video beside the answers, so both stay big however many names appear.
const beside = (pic, tiles) => (pic ? el('div.split', {}, pic, tiles) : tiles);
// Names sit on the answer each person chose. Sort questions have no single choice, so their names go in one row.
function paintPicks() {
  $('.stage').classList.toggle('crowd', v.players.length > 12); $('.stage').classList.toggle('after', v.phase === 'reveal');
  const sort = v.question.type === 'sort', name = (n) => v.players.find((p) => p.n === n)?.name, row = $('#pickrow');
  const fill = (box, list) => { const k = list.join('\n'); if (box && box.dataset.k !== k) { box.dataset.k = k; box.replaceChildren(...list.map((t) => el('span', { dir: 'auto' }, t))); } };
  if (v.picks && !sort) { v.question.options.forEach((_, i) => fill($('#pick' + i), v.picks.filter((p) => p.a === i).map((p) => name(p.n)).filter(Boolean))); fill(row, []); }
  else {
    const total = v.question.options.length;
    fill(row, v.phase === 'reveal' ? (v.picks || []).filter((p) => name(p.n)).sort((a, b) => b.share - a.share).map((p) => `${name(p.n)} ${Math.round(p.share * total)}/${total}`) : (v.picks || []).map((p) => name(p.n)).filter(Boolean)); // nothing shows before the answer unless picks are live
  }
}
const heading = (right) => el('div.status', {}, el('span', {}, `Question ${v.q + 1} of ${v.total}`), right);

function draw() {
  const k = v.phase + v.q;
  if (v.phase === 'lobby') return lobby(k === drawn, drawn = k);
  if (k === drawn) { if (v.phase === 'open') answered(); return; }
  drawn = k;
  ({ show, open, reveal, board, end: board })[v.phase]();
}
function lobby(same) {
  if (same) { const l = v.players.map((p) => p.n).join(); if (l !== $('.names').dataset.l) { $('.names').replaceChildren(...names()); $('.names').dataset.l = l; $('#n').textContent = who(); $('#go').disabled = !v.players.length; } return; }
  const link = `${location.origin}/?c=${code}`, qr = qrcode(0, 'M'); qr.addData(link); qr.make();
  const pic = el('div.qr', { role: 'img', 'aria-label': 'QR code to join' }); pic.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
  const list = el('div.names', {}, names()); list.dataset.l = v.players.map((p) => p.n).join();
  const go = btn('Start', 'next'); go.disabled = !v.players.length;
  frame(el('div.lobby', {}, pic, el('div', { style: 'display:grid;gap:1em;min-width:0' }, el('p', { style: 'font-size:1.4em;font-weight:600' }, `Scan the code, or go to ${location.host} and type`), el('p.code', {}, code), el('p', { id: 'n', style: 'font-weight:700' }, who()), list)), go);
}
const who = () => v.players.length ? `${v.players.length} joined` : 'Waiting for players';
const ready = (n) => frame(el('p.count.pop', { style: 'font-size:5em' }, `Question ${n}`));
function show() {
  let gone = false;
  const start = (delay = 0) => { if (gone) return; gone = true; auto = setTimeout(() => v.phase === 'show' && act('open'), delay); };
  const q = v.q, m = media((d) => { if (v.q === q && v.phase === 'show') start(d); });
  frame(el('div', { style: 'display:contents' }, heading(), title(), m || el('div', { style: 'flex:1' })), btn('Open answers', 'open'), el('button.plain', { onclick: () => act('skip') }, 'Skip question'));
  if (!m) start();
}
function answered() {
  paintPicks();
  const n = v.answered?.length || 0, s = $('#ans'); if (s) s.textContent = `${n} of ${v.players.length} answered`;
  if (n && n >= v.players.length) act('reveal');
}
function open() {
  const q = v.question, at = v.openAt, end = at + q.seconds * 1000, clock = el('span.clock'), body = el('div', { style: 'display:contents' }), isQ = v.q;
  const pic = media(), tiles = el(`div.tiles${pic ? '' : '.solo'}`, {}, q.options.map((o, i) => tile(o, i)));
  const big = el('p.count', { style: 'font-size:5em' }, `Question ${v.q + 1}`);
  body.append(big);
  frame(body, btn('Show the answer', 'reveal'), el('button.plain', { onclick: () => act('skip') }, 'Skip question'), el('strong', { id: 'ans' }));
  let live = false;
  (function tick() {
    const t = now();
    // Question, photo and answers all appear together, at the same moment as on the phones.
    if (t >= at && !live) { live = true; body.replaceChildren(heading(clock), title(), beside(pic, tiles), el('div.picks', { id: 'pickrow' })); paintPicks(); }
    if (live) clock.textContent = Math.max(0, Math.ceil((end - t) / 1000));
    if (t > end + 1200) { if (v.q === isQ && v.phase === 'open') act('reveal'); return; }
    raf = requestAnimationFrame(tick);
  })();
  answered();
}
function reveal() {
  const q = v.question, w = v.winners || [];
  const pic = media();
  const tiles = q.type === 'sort'
    ? el(`div.tiles.sorted${pic ? '' : '.solo'}`, {}, q.correct.map((i, n) => el(`div.tile.c${i}`, {}, el('strong', {}, String(n + 1)), say('span.txt', q.options[i]))))
    : el(`div.tiles${pic ? '' : '.solo'}`, {}, q.options.map((o, i) => tile(o, i, i === q.correct ? '.pop' : '.dim', i === q.correct && el('span', {}, '✓'), el('span', {}, String(v.tally[i])))));
  const line = w.length ? el('p', { style: 'font-size:1.2em;font-weight:700' }, 'Fastest: ', w.slice(0, 3).flatMap((x, i) => [i ? ', ' : '', say('bdi', x.name), ` ${(x.ms / 1000).toFixed(1)}s`])) : el('p', { style: 'font-size:1.2em;font-weight:700' }, q.type === 'sort' ? 'Nobody got the full order' : 'Nobody got it');
  frame(el('div', { style: 'display:contents' }, heading(), title(), beside(pic, tiles), el('div.picks', { id: 'pickrow' }), q.story && say('p.story.pop', q.story), line), btn(v.q + 1 === v.total ? 'Final result' : 'Scores', 'next'));
  paintPicks();
}
function board() {
  const end = v.phase === 'end', n = v.players.length;
  // Everyone fits on the screen: more players means more columns and smaller rows.
  const cols = n <= 8 ? 1 : n <= 24 ? 2 : n <= 39 ? 3 : 4, rows = Math.ceil(n / cols);
  frame(el('div', { style: 'display:contents' }, el('h1.qtext', {}, end ? 'Final result' : 'Scores'),
    el(cols > 1 ? 'ol.board.many' : 'ol.board', { style: `--rows:${rows};--cols:${cols}` }, v.players.map((p) => el('li.pop', {}, el('span', {}, String(p.rank)), el('span.who', {}, say('bdi', p.name), p.streak >= 3 && el('span.hot', { role: 'img', 'aria-label': `${p.streak} right in a row` }, ` 🔥${p.streak}`)), el('span.plus', {}, !end && p.gained ? `+${p.gained}` : ''), el('span', {}, String(p.score)))))), end ? '' : btn('Next question', 'next'));
}
