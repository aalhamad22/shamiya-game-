import { $, el, say, api, store, uuid, shape } from './common.js';
const app = $('#app');
const url = new URLSearchParams(location.search);
let code = (url.get('c') || '').toUpperCase(), pid = store.get('pid'), drawn = '', off = 0, bestRtt = 1e9, view = null, sent = {}, timer, raf, order = [], misses = 0;
const photos = {};
// Load a question's photo once, ahead of time when we can.
function photo(q) {
  return (photos[q + code] ||= el('img.qpic', { alt: '', src: `/api/games/${code}/photo?pid=${pid}&q=${q}`, onerror() { this.remove(); delete photos[q + code]; } }));
}
if (!pid) store.set('pid', pid = uuid());
const now = () => Date.now() + off;
const mid = (...kids) => el('main.mid', {}, ...kids);
const bar = () => el('div.bar', {}, say('span', view.name), el('span', {}, `${view.score} pts`));
const page = (...kids) => { cancelAnimationFrame(raf); app.replaceChildren(el('div.phone', {}, el('div.sadu'), ...kids)); };

function join(note = '') {
  clearTimeout(timer); drawn = 'join';
  const c = el('input', { id: 'c', value: code, maxLength: 4, autocapitalize: 'characters', autocomplete: 'off', style: 'text-transform:uppercase;font-size:1.6rem;font-weight:800;letter-spacing:.15em' });
  const n = el('input', { id: 'n', value: store.get('playName') || '', maxLength: 16, dir: 'auto', autocomplete: 'nickname', style: 'font-size:1.3rem' });
  const err = el('p.err', { role: 'alert' }, note), go = el('button', {}, 'Join');
  page(el('main', {}, el('h1.huge', {}, 'Shamiya Game'), el('form', { style: 'display:grid;gap:16px', async onsubmit(e) {
    e.preventDefault(); code = c.value.trim().toUpperCase(); err.textContent = '';
    if (!/^[A-Z]{4}$/.test(code)) return err.textContent = 'Type the 4-letter code from the big screen.';
    if (!n.value.trim()) return err.textContent = 'Type your name first.';
    go.disabled = true;
    try { await api('POST', `games/${code}/join`, { pid, name: n.value }); store.set('playName', n.value.trim()); history.replaceState(null, '', '/?c=' + code); drawn = ''; poll(); }
    catch (x) { err.textContent = x.message; go.disabled = false; }
  } }, el('div', {}, el('label', { htmlFor: 'c' }, 'Game code'), c), el('div', {}, el('label', { htmlFor: 'n' }, 'Your name'), n), err, go)));
  (code ? n : c).focus();
}
async function poll() {
  clearTimeout(timer);
  let wait = 1000;
  try {
    const t0 = Date.now(), v = await api('GET', `games/${code}/me?pid=${pid}`, undefined, { timeout: 6000 }), t1 = Date.now();
    // Keep the clock reading from the quickest reply: it is the most accurate.
    if (t1 - t0 <= bestRtt) { bestRtt = t1 - t0; off = v.now - (t0 + t1) / 2; } else bestRtt += 20;
    misses = 0; view = v;
    if (v.photo !== undefined) photo(v.photo);
    if (v.phase === 'gone') return join(drawn ? 'You are not in this game. Join again to play.' : '');
    draw();
    if (v.phase === 'end') return;
    // Check often when a question could appear, less while waiting in the lobby or thinking.
    wait = v.phase === 'lobby' ? 1000 : v.phase === 'open' && !sent[v.q] ? 1500 : 600;
  } catch (e) {
    if (e.status === 404) return join('No game with that code.');
    if (++misses === 4 && view) { page(bar(), mid(el('h1.huge', {}, 'Reconnecting…'), el('p.lead', {}, 'Check your internet.'))); drawn = ''; }
    wait = 1500;
  }
  if (!document.hidden) timer = setTimeout(poll, wait);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && view && drawn !== 'join') poll(); });
let lock; const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } };
addEventListener('pointerdown', () => { if (!lock || lock.released) awake(); });

function draw() {
  const k = [view.phase, view.q, view.phase === 'lobby' ? 0 : view.score].join();
  if (k === drawn) return;
  drawn = k;
  if (view.phase === 'lobby') return page(bar(), mid(el('h1.huge', {}, 'You’re in'), el('p.lead', {}, 'Watch the big screen. The game starts soon.')));
  if (view.phase === 'show') { order = []; return page(bar(), mid(el('p.lead', {}, `Question ${view.q + 1} of ${view.total}`), el('h1.huge', {}, 'Look at the big screen'))); }
  if (view.phase === 'open') return open();
  if (view.phase === 'reveal' || view.phase === 'board') return result();
  page(bar(), mid(el('p.lead', {}, view.rank === 1 ? 'You won' : 'Final place'), el('h1.huge', {}, `${view.rank} of ${view.of}`), el('p.lead', {}, `${view.score} points`), el('button', { onclick() { code = ''; history.replaceState(null, '', '/'); join(); } }, 'Join another game')));
}
function result() {
  const r = view.result;
  const head = !r || r.none ? 'No answer' : r.share === 1 ? 'Correct!' : r.share > 0 ? 'Partly right' : 'Wrong';
  const body = mid(el('h1.huge.pop', {}, head), el('p.huge', {}, `+${r?.points || 0}`),
    r?.bonus > 0 && el('p.lead', {}, `Includes +${r.bonus} streak bonus`),
    r?.streak >= 3 && el('p.lead', { style: 'font-weight:700' }, `🔥 ${r.streak} right in a row. ${r.bonus > 0 ? 'Keep going!' : 'Your next right answer is worth 1.15x'}`), el('p.lead', {}, `You are ${view.rank} of ${view.of}`));
  page(bar(), body);
}
const waiting = () => page(bar(), mid(el('h1.huge.pop', {}, 'Answer in'), el('p.lead', {}, 'Waiting for the others.')));
function open() {
  if (sent[view.q]) return waiting();
  const q = view.q, { type, text, options, seconds } = view.pad, pic = view.photo === q && photo(q), at = view.openAt, end = at + seconds * 1000;
  order = [];
  const num = el('p.huge'), wrap = mid(el('p.lead', {}, 'Get ready'), num);
  page(bar(), wrap);
  let live = false;
  const fill = el('i');
  (function tick() {
    const t = now();
    if (t < at) num.textContent = Math.ceil((at - t) / 1000);
    else if (!live) { live = true; pad(); }
    if (live) fill.style.transform = `scaleX(${Math.max(0, (end - t) / (end - at))})`;
    if (t > end + 200) { if (!sent[q]) page(bar(), mid(el('h1.huge', {}, 'Time’s up'))); return; }
    raf = requestAnimationFrame(tick);
  })();
  function pad() {
    const err = el('p.err', { role: 'alert' });
    async function submit(answer) {
      const elapsed = now() - at;
      box.querySelectorAll('button').forEach((b) => { b.disabled = true; }); err.textContent = '';
      for (let i = 0; i < 4; i++) {
        try { await api('POST', `games/${code}/answer`, { pid, q, answer, elapsed }, { timeout: 5000 }); sent[q] = 1; clearTimeout(timer); timer = setTimeout(poll, 400); if (view.q === q && view.phase === 'open') waiting(); return; }
        catch (e) { if (!e.offline && e.status !== 500) { err.textContent = e.message; if (e.status === 400) paint(); return; } err.textContent = 'Weak internet, sending again…'; await new Promise((r) => setTimeout(r, 400)); }
      }
      err.textContent = 'Could not send. Tap again.'; paint();
    }
    const box = el('div.answers');
    const send = type === 'sort' && el('button', { disabled: true, onclick() { this.disabled = true; submit([...order]); } }, 'Send my order');
    function paint() {
      box.replaceChildren(...options.map((o, i) => {
        const p = order.indexOf(i);
        return el(`button.ans.c${i}`, { type: 'button', 'aria-label': type === 'sort' ? `${o}${p >= 0 ? `, position ${p + 1}` : ''}` : null, onclick() {
          if (type !== 'sort') { this.classList.add('picked'); return submit(i); }
          p >= 0 ? order.splice(p, 1) : order.push(i);
          paint();
        } }, type === 'sort' ? el('span.pos', {}, p >= 0 ? String(p + 1) : '') : shape(i), say('span.txt', o));
      }));
      if (send) send.disabled = order.length !== options.length;
    }
    paint();
    app.replaceChildren(el('div.phone', {}, !pic && el('div.sadu'), bar(), el(pic ? 'main.withpic' : 'main', {}, el('div.timer', {}, fill), text && say(text.length > 90 ? 'h1.pq.long' : 'h1.pq', text), pic, type === 'sort' && el('p.lead', {}, 'Tap them in order, first to last. Tap again to undo.'), box, err, send)));
  }
}
if (/^[A-Z]{4}$/.test(code)) { page(mid(el('p.lead', {}, 'Joining…'))); poll(); } else join();
