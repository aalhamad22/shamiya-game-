// The whole back end: one function serving /api/*, storing everything in Netlify Blobs.
import { getStore } from '@netlify/blobs';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const config = { path: '/api/*' };

const DAY = 864e5;
const TYPES = ['choice', 'tf', 'sort'];
const MAX_CHUNK = 4e6;
const MAX_CHUNKS = 40;
const LEAD = 1500; // just long enough for every phone to hear about a question, so all open at the same moment
const GRACE = 1500; // late network arrivals still count
const UUID = /^[0-9a-f-]{36}$/;

const db = (name) => getStore({ name, consistency: 'strong' });
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
class Oops extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const clamp = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, +v)) : d);

/* ---------- access ---------- */
function password() {
  const p = process.env.ADMIN_PASSWORD;
  if (!p) throw new Oops(500, 'ADMIN_PASSWORD is not set on the site.');
  return p;
}
const sign = (text) => createHmac('sha256', password()).update(text).digest('hex');
function same(a, b) {
  const x = Buffer.from(createHmac('sha256', 'cmp').update(String(a)).digest());
  const y = Buffer.from(createHmac('sha256', 'cmp').update(String(b)).digest());
  return timingSafeEqual(x, y);
}
function isAdmin(req) {
  const [exp, mac] = (req.headers.get('x-admin') || '').split('.');
  return !!mac && +exp > Date.now() && same(mac, sign('admin.' + exp));
}
function needAdmin(req) {
  if (!isAdmin(req)) throw new Oops(401, 'Please sign in again.');
}
async function friendKey(rotate) {
  const s = db('settings');
  let key = rotate ? null : await s.get('friend-key');
  if (!key) {
    key = randomBytes(6).toString('hex');
    await s.set('friend-key', key);
  }
  return key;
}
async function needContributor(req) {
  if (isAdmin(req)) return 'admin';
  const k = req.headers.get('x-key');
  if (k && same(k, await friendKey())) return 'friend';
  throw new Oops(401, 'This link no longer works. Ask for a new one.');
}

/* ---------- questions ---------- */
function cleanQuestion(b) {
  if (!UUID.test(b?.id || '')) throw new Oops(400, 'Bad question id.');
  if (!TYPES.includes(b.type)) throw new Oops(400, 'Bad question type.');
  const q = {
    id: b.id, type: b.type, text: str(b.text, 400), story: str(b.story, 1000), by: str(b.by, 40),
    seconds: clamp(b.seconds, 5, 120, 20), media: null,
  };
  if (!q.text) throw new Oops(400, 'The question is empty.');
  if (b.type === 'tf') {
    q.options = ['True', 'False'];
    q.correct = b.correct === 1 ? 1 : 0;
  } else {
    q.options = (Array.isArray(b.options) ? b.options : []).map((o) => str(o, 120)).filter(Boolean).slice(0, 6);
    if (q.options.length < 2) throw new Oops(400, 'Add at least two answers.');
    // choice: index of the right answer. sort: options are stored in the right order.
    q.correct = b.type === 'choice' ? clamp(b.correct, 0, q.options.length - 1, 0) | 0 : null;
  }
  if (b.media) {
    const m = b.media;
    if (!UUID.test(m.id || '') || !['image', 'video'].includes(m.kind)) throw new Oops(400, 'Bad media.');
    q.media = {
      id: m.id, kind: m.kind, chunks: clamp(m.chunks, 1, MAX_CHUNKS, 1) | 0,
      mime: /^(image|video)\/[\w.+-]+$/.test(m.mime) ? m.mime : m.kind === 'image' ? 'image/jpeg' : 'video/mp4',
    };
  }
  return q;
}
async function allQuestions() {
  const s = db('questions');
  const { blobs } = await s.list();
  const qs = await Promise.all(blobs.map((b) => s.get(b.key, { type: 'json' })));
  return qs.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
}
// The organiser's own "needs a fix" mark. Saving an edit clears it; approving keeps it.
const cleanFix = (f) => (f ? { note: str(f.note, 500) } : undefined);
const sameName = (n) => str(n, 40).replace(/\s+/g, ' ').toLowerCase();
async function dropMedia(m) {
  if (!m) return;
  await Promise.all(Array.from({ length: m.chunks }, (_, i) => db('media').delete(`${m.id}/${i}`)));
}

/* ---------- game ---------- */
function shuffle(a) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}
// Freeze a question for this game, with its answers in a random display order.
function deal(q) {
  const idx = q.options.map((_, i) => i);
  let order = q.type === 'tf' ? idx : shuffle(idx);
  if (q.type === 'sort') while (order.every((v, i) => v === i)) order = shuffle(idx);
  return {
    id: q.id, type: q.type, text: q.text, story: q.story, media: q.media, seconds: q.seconds,
    options: order.map((i) => q.options[i]),
    correct: q.type === 'sort' ? idx.map((i) => order.indexOf(i)) : order.indexOf(q.correct),
  };
}
// Right answer: 1000 points if instant, sliding to 500 at the buzzer. Sort gives part marks per item in place.
export function score(q, answer, elapsed) {
  let share;
  if (q.type === 'sort') {
    if (!Array.isArray(answer)) return { share: 0, points: 0 };
    share = q.correct.filter((v, i) => answer[i] === v).length / q.correct.length;
  } else share = answer === q.correct ? 1 : 0;
  const t = Math.min(1, Math.max(0, elapsed / (q.seconds * 1000)));
  return { share, points: Math.round(share * (1000 - 500 * t)) };
}
// After 3 fully right answers in a row, each further right one is worth 1.15x, until a miss.
export const STREAK = 3, BONUS = 1.15;
export function withStreak(r, before) {
  if (r.share !== 1) return { ...r, streak: 0, bonus: 0 };
  const points = before >= STREAK ? Math.round(r.points * BONUS) : r.points;
  return { ...r, points, bonus: points - r.points, streak: before + 1 };
}
function validAnswer(q, a) {
  const n = q.options.length;
  const ok = (v) => Number.isInteger(v) && v >= 0 && v < n;
  return q.type === 'sort' ? Array.isArray(a) && a.length === n && a.every(ok) && new Set(a).size === n : ok(a);
}
function ranking(roster, scores) {
  const rows = roster.filter((p) => !p.out).map((p) => ({ n: p.n, name: p.name, score: scores[p.pid] || 0, pid: p.pid }));
  rows.sort((a, b) => b.score - a.score || a.n - b.n);
  rows.forEach((r, i) => { r.rank = i && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1; });
  return rows;
}
async function editRoster(code, fn) {
  const g = db('games');
  for (let i = 0; i < 25; i++) {
    const cur = await g.getWithMetadata(`${code}/players`, { type: 'json' });
    if (!cur) throw new Oops(404, 'No game with that code.');
    const list = cur.data;
    const out = fn(list);
    if (out === false) return list;
    const w = await g.setJSON(`${code}/players`, list, { onlyIfMatch: cur.etag });
    if (w.modified) return list;
    await new Promise((r) => setTimeout(r, 30 + Math.random() * 150));
  }
  throw new Oops(503, 'Busy, try again.');
}
async function loadGame(code) {
  const g = db('games');
  const [state, players] = await Promise.all([
    g.get(`${code}/state`, { type: 'json' }), g.get(`${code}/players`, { type: 'json' }),
  ]);
  if (!state || !players) throw new Oops(404, 'No game with that code.');
  return { state, players };
}
const currentQ = (code, st) => (st.q >= 0 ? db('games').get(`${code}/q/${st.q}`, { type: 'json' }) : null);
const readAnswers = async (code, qi, roster) => {
  const g = db('games');
  const list = roster.filter((p) => !p.out);
  const got = await Promise.all(list.map((p) => g.get(`${code}/a/${qi}/${p.pid}`, { type: 'json' })));
  return list.map((p, i) => ({ p, a: got[i] }));
};

async function hostView(code, known) {
  const { state, players } = known || await loadGame(code);
  const q = known?.q || await currentQ(code, state);
  const revealed = ['reveal', 'board', 'end'].includes(state.phase);
  const view = {
    now: Date.now(), code, phase: state.phase, q: state.q, total: state.total, openAt: state.openAt,
    players: ranking(players, state.scores).map(({ pid, ...r }) => ({ ...r, gained: state.last?.[pid]?.points || 0, streak: state.streaks?.[pid] || 0 })),
    question: q && { ...q, correct: revealed ? q.correct : undefined, story: revealed ? q.story : undefined, by: undefined }, // who added it is for the back end only
    next: ['lobby', 'reveal', 'board'].includes(state.phase) ? state.media?.[state.q + 1] : undefined,
    tally: state.tally, winners: state.winners,
  };
  if (state.phase === 'open') {
    const ans = await readAnswers(code, state.q, players);
    view.answered = ans.filter((x) => x.a).map((x) => x.p.n);
    if (state.live) view.picks = ans.filter((x) => x.a).map((x) => ({ n: x.p.n, a: x.a.answer }));
  }
  if (state.phase === 'reveal') view.picks = players.filter((p) => !p.out && state.last?.[p.pid]?.pick !== undefined).map((p) => ({ n: p.n, a: state.last[p.pid].pick, share: state.last[p.pid].share }));
  return view;
}
const isPhoto = (m) => m?.kind === 'image';
function phoneView(state, players, pid) {
  const me = players.find((p) => p.pid === pid);
  if (!me || me.out) return { now: Date.now(), phase: 'gone' };
  const rows = ranking(players, state.scores);
  const mine = rows.find((r) => r.pid === pid);
  const v = {
    now: Date.now(), phase: state.phase, q: state.q, total: state.total, name: me.name,
    score: mine.score, rank: mine.rank, of: rows.length,
  };
  // Phones get the question and the choices, never which one is right. `photo` is a question number to load a photo for.
  if (state.phase === 'open') Object.assign(v, { openAt: state.openAt, pad: state.pad, photo: isPhoto(state.media?.[state.q]) ? state.q : undefined });
  else if (isPhoto(state.media?.[state.q + 1])) v.photo = state.q + 1; // fetch ahead, so it is there on time
  if (['reveal', 'board'].includes(state.phase)) v.result = state.last?.[pid] || null;
  return v;
}

async function act(code, b, later) {
  const g = db('games');
  const { state, players } = await loadGame(code);
  if (b.action === 'kick') {
    await editRoster(code, (l) => { const p = l.find((x) => x.n === b.n); if (!p) return false; p.out = true; });
    return null;
  }
  // The screen says where it thinks the game is, so a double click cannot skip a question.
  if (b.q !== state.q || b.phase !== state.phase) return { state, players };
  let q = null;
  const save = async () => { await g.setJSON(`${code}/state`, state); return { state, players, q }; };
  const open = () => Object.assign(state, { phase: 'open', openAt: Date.now() + LEAD, pad: { type: q.type, text: q.text, options: q.options, seconds: q.seconds } });
  // The question and its answers appear together. Only a video plays first.
  const show = async (i) => {
    q = await g.get(`${code}/q/${i}`, { type: 'json' });
    Object.assign(state, { q: i, phase: 'show', openAt: 0, pad: null, last: null, tally: null, winners: null });
    if (q.media?.kind !== 'video') open();
  };

  if (b.action === 'next' && ['lobby', 'reveal', 'board'].includes(state.phase)) {
    if (state.phase === 'reveal') state.phase = 'board';
    else if (state.q + 1 < state.total) await show(state.q + 1);
    else state.phase = 'end';
    if (state.phase === 'board' && state.q + 1 === state.total) state.phase = 'end';
    return save();
  }
  if (b.action === 'skip' && ['show', 'open'].includes(state.phase)) {
    if (state.q + 1 < state.total) await show(state.q + 1); else state.phase = 'end';
    return save();
  }
  if (b.action === 'open' && state.phase === 'show') {
    q = await currentQ(code, state);
    open();
    return save();
  }
  if (b.action === 'reveal' && state.phase === 'open') {
    const [cur, ans] = await Promise.all([currentQ(code, state), readAnswers(code, state.q, players)]);
    q = cur;
    state.last = {};
    state.streaks ||= {};
    state.tally = q.options.map(() => 0);
    const right = [];
    for (const { p, a } of ans) {
      if (!a) { state.streaks[p.pid] = 0; state.last[p.pid] = { points: 0, share: 0, none: true }; continue; }
      const r = withStreak(score(q, a.answer, a.elapsed), state.streaks[p.pid] || 0);
      state.streaks[p.pid] = r.streak;
      state.last[p.pid] = { ...r, pick: a.answer };
      state.scores[p.pid] = (state.scores[p.pid] || 0) + r.points;
      if (q.type !== 'sort') state.tally[a.answer]++;
      if (r.share === 1) right.push({ name: p.name, points: r.points, ms: a.elapsed });
    }
    state.winners = right.sort((x, y) => x.ms - y.ms);
    state.phase = 'reveal';
    // Noting that it was played must not hold up the big screen.
    await later((async () => {
      const qs = db('questions'), orig = await qs.get(cur.id, { type: 'json' });
      if (orig) await qs.setJSON(cur.id, { ...orig, playedAt: Date.now() });
    })());
    return save();
  }
  return { state, players };
}

/* ---------- routes ---------- */
async function route(req, later) {
  const url = new URL(req.url);
  const [root, a, b] = url.pathname.replace(/^\/api\/?/, '').split('/').map(decodeURIComponent);
  const M = req.method;
  const body = async () => { try { return (await req.json()) || {}; } catch { throw new Oops(400, 'Bad request.'); } };

  if (root === 'login' && M === 'POST') {
    const { password: p } = await body();
    if (!same(p, password())) {
      await new Promise((r) => setTimeout(r, 800));
      throw new Oops(401, 'Wrong password.');
    }
    const exp = Date.now() + 60 * DAY;
    return { token: `${exp}.${sign('admin.' + exp)}` };
  }
  if (root === 'whoami') return { role: await needContributor(req) };
  if (root === 'fix' && M === 'POST') {
    needAdmin(req);
    const { id, fix } = await body(), s = db('questions');
    const old = UUID.test(id || '') && await s.get(id, { type: 'json' });
    if (!old) throw new Oops(404, 'This question was removed.');
    await s.setJSON(id, { ...old, fix: cleanFix(fix) });
    return { ok: true };
  }
  if (root === 'unplay' && M === 'POST') {
    // After a test game: put these questions back in "Ready". Nothing is deleted.
    needAdmin(req);
    const { ids } = await body(), s = db('questions');
    if (!Array.isArray(ids) || !ids.every((i) => UUID.test(i))) throw new Oops(400, 'Bad request.');
    const done = await Promise.all(ids.map(async (i) => {
      const old = await s.get(i, { type: 'json' });
      if (!old?.playedAt) return 0;
      const { playedAt, ...q } = old;
      await s.setJSON(i, q);
      return 1;
    }));
    return { reset: done.reduce((n, x) => n + x, 0) };
  }
  if (root === 'my-count') {
    await needContributor(req);
    const who = sameName(url.searchParams.get('by'));
    return { count: who ? (await allQuestions()).filter((q) => sameName(q.by) === who).length : 0 };
  }
  if (root === 'friend-key') {
    needAdmin(req);
    return { key: await friendKey(M === 'POST') };
  }

  if (root === 'media' && UUID.test(a || '') && /^\d{1,2}$/.test(b || '') && +b < MAX_CHUNKS) {
    const key = `${a}/${+b}`;
    if (M === 'PUT') {
      await needContributor(req);
      const buf = await req.arrayBuffer();
      if (!buf.byteLength || buf.byteLength > MAX_CHUNK) throw new Oops(413, 'That piece is too large.');
      // Never overwrite, so a friend link cannot replace existing media. A retry simply succeeds.
      await db('media').set(key, buf, { onlyIfNew: true });
      return { ok: true };
    }
    // Friends only ever learn the id of media on their own questions.
    await needContributor(req);
    const buf = await db('media').get(key, { type: 'arrayBuffer' });
    if (!buf) throw new Oops(404, 'Missing media.');
    return new Response(buf, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, max-age=604800' } });
  }

  if (root === 'questions') {
    const s = db('questions');
    // A question's random id is known only to the device that added it (and the admin), so it acts as the key to edit it.
    if (a && (M === 'GET' || M === 'PUT')) {
      const role = await needContributor(req);
      const old = UUID.test(a) && await s.get(a, { type: 'json' });
      if (!old) throw new Oops(404, 'This question was removed from the game.');
      if (M === 'GET') { const { status, playedAt, createdAt, fix, ...q } = old; return { question: q }; }
      const q = cleanQuestion({ ...(await body()), id: a });
      // A friend's change needs approving again, and cannot be put under another name.
      await s.setJSON(a, { ...old, ...q, ...(role === 'friend' ? { by: old.by, status: 'pending', edited: true } : {}) });
      if (old.media && old.media.id !== q.media?.id) await dropMedia(old.media);
      return { ok: true };
    }
    if (M === 'GET') { needAdmin(req); return { questions: await allQuestions() }; }
    if (M === 'POST') {
      const role = await needContributor(req);
      const b = await body(), q = cleanQuestion(b);
      const old = await s.get(q.id, { type: 'json' });
      if (role === 'friend') {
        if (!q.by) throw new Oops(400, 'Sign in with your name first.');
        // Friends can only add. Sending the same one twice after a dropped connection is harmless.
        if (!old) await s.setJSON(q.id, { ...q, status: 'pending', createdAt: Date.now() }, { onlyIfNew: true });
        return { ok: true };
      }
      await s.setJSON(q.id, { ...q, status: 'approved', createdAt: old?.createdAt || Date.now(), playedAt: old?.playedAt, fix: cleanFix(b.fix) });
      if (old?.media && old.media.id !== q.media?.id) await dropMedia(old.media);
      return { ok: true };
    }
    if (M === 'DELETE') {
      needAdmin(req);
      const old = await s.get(a, { type: 'json' });
      if (old) { await s.delete(a); await dropMedia(old.media); }
      return { ok: true };
    }
  }

  if (root === 'games' && M === 'POST' && !a) {
    needAdmin(req);
    const o = await body();
    let qs = (await allQuestions()).filter((q) => q.status === 'approved' && (o.replay || !q.playedAt));
    qs = (o.shuffle === false ? qs.reverse() : shuffle(qs)).slice(0, clamp(o.count, 1, 100, 10));
    if (!qs.length) throw new Oops(400, 'No questions are ready. Add or approve some first.');
    const g = db('games');
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code;
    do code = Array.from(randomBytes(4), (x) => abc[x % abc.length]).join('');
    while (await g.get(`${code}/state`));
    await Promise.all(qs.map((q, i) => g.setJSON(`${code}/q/${i}`, deal(q))));
    await g.setJSON(`${code}/players`, []);
    await g.setJSON(`${code}/state`, { phase: 'lobby', q: -1, total: qs.length, openAt: 0, scores: {}, live: o.live !== false, media: qs.map((q) => q.media) });
    return { code, media: qs.map((q) => q.media).filter(Boolean) };
  }

  if (root === 'games' && /^[A-Z]{4}$/.test(a || '')) {
    if (b === 'host' && M === 'GET') { needAdmin(req); return hostView(a); }
    if (b === 'act' && M === 'POST') { needAdmin(req); return hostView(a, await act(a, await body(), later)); }
    if (b === 'join' && M === 'POST') {
      const o = await body();
      const name = str(o.name, 16);
      if (!name || !UUID.test(o.pid || '')) throw new Oops(400, 'Type your name first.');
      const { state } = await loadGame(a);
      if (state.phase === 'end') throw new Oops(410, 'That game is over.');
      await editRoster(a, (l) => {
        const me = l.find((p) => p.pid === o.pid);
        if (me && !me.out) return false;
        if (l.some((p) => !p.out && p.name.toLowerCase() === name.toLowerCase())) throw new Oops(409, 'That name is taken. Try another.');
        if (me) { me.out = false; me.name = name; return; }
        if (l.length >= 60) throw new Oops(403, 'The game is full.');
        l.push({ pid: o.pid, n: l.length + 1, name });
      });
      return { ok: true };
    }
    if (b === 'me' && M === 'GET') {
      const { state, players } = await loadGame(a);
      return phoneView(state, players, url.searchParams.get('pid'));
    }
    if (b === 'photo' && M === 'GET') {
      const { state, players } = await loadGame(a);
      const pid = url.searchParams.get('pid'), n = +url.searchParams.get('q'), m = state.media?.[n];
      if (!players.some((p) => p.pid === pid && !p.out) || !(n <= state.q + 1) || !isPhoto(m)) throw new Oops(404, 'No photo.');
      const parts = await Promise.all(Array.from({ length: m.chunks }, (_, i) => db('media').get(`${m.id}/${i}`, { type: 'arrayBuffer' })));
      if (parts.some((p) => !p)) throw new Oops(404, 'No photo.');
      return new Response(new Blob(parts), { headers: { 'content-type': m.mime, 'cache-control': 'private, max-age=86400' } });
    }
    if (b === 'answer' && M === 'POST') {
      const at = Date.now();
      const o = await body();
      const { state, players } = await loadGame(a);
      if (!players.some((p) => p.pid === o.pid && !p.out)) throw new Oops(403, 'You are not in this game.');
      const spent = at - state.openAt;
      if (state.phase !== 'open' || state.q !== o.q || spent < -300 || spent > state.pad.seconds * 1000 + GRACE) throw new Oops(409, 'Too late!');
      if (!validAnswer(state.pad, o.answer)) throw new Oops(400, 'Bad answer.');
      // Trust the phone's own stopwatch, within 2s of ours, so slow internet does not cost points.
      const elapsed = Math.round(clamp(o.elapsed, Math.max(0, spent - 2000), Math.max(0, spent), Math.max(0, spent)));
      await db('games').setJSON(`${a}/a/${o.q}/${o.pid}`, { answer: o.answer, elapsed }, { onlyIfNew: true });
      return { ok: true };
    }
  }
  throw new Oops(404, 'Not found.');
}

export default async (req, context) => {
  const later = (p) => { if (!context?.waitUntil) return p; context.waitUntil(p.catch(console.error)); };
  try {
    const out = await route(req, later);
    return out instanceof Response ? out : json(out);
  } catch (e) {
    if (e instanceof Oops) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Something went wrong. Try again.' }, 500);
  }
};
