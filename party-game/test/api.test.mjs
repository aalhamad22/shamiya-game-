import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { start } from './dev-server.mjs';

const s = process.env.BASE_URL ? { url: process.env.BASE_URL, async stop() {} } : await start(0);
const PW = process.env.ADMIN_PASSWORD || 'test';
let token = '', key = '';
const call = async (method, path, body, h = {}) => {
  const raw = body instanceof Uint8Array;
  const r = await fetch(`${s.url}/api/${path}`, { method, headers: h, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  return { status: r.status, data: r.headers.get('content-type').includes('json') ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
};
const A = () => ({ 'x-admin': token }), F = () => ({ 'x-key': key });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  // access
  assert.equal((await call('POST', 'login', { password: 'nope' })).status, 401);
  assert.equal((await call('GET', 'questions')).status, 401);
  assert.equal((await call('GET', 'questions', undefined, { 'x-admin': '9999999999999.abc' })).status, 401);
  token = (await call('POST', 'login', { password: PW })).data.token;
  key = (await call('GET', 'friend-key', undefined, A())).data.key;
  assert.equal((await call('GET', 'questions', undefined, F())).status, 401, 'friends cannot read questions');
  assert.equal((await call('GET', 'friend-key', undefined, F())).status, 401);

  // media + friend submission, sent twice
  const m = id(), bytes = new Uint8Array([1, 2, 3]);
  assert.equal((await call('PUT', `media/${m}/0`, bytes)).status, 401);
  assert.equal((await call('PUT', `media/${m}/0`, bytes, F())).status, 200);
  assert.equal((await call('PUT', `media/${m}/0`, new Uint8Array([9]), F())).status, 200);
  assert.deepEqual((await call('GET', `media/${m}/0`, undefined, A())).data, bytes);
  assert.equal((await call('GET', `media/${m}/0`)).status, 401);
  const q1 = { id: id(), type: 'choice', text: 'من هذا؟', options: ['Ali', 'Omar', 'Sara'], correct: 1, seconds: 10, by: 'Sara', story: 'SECRETSTORY', media: { id: m, kind: 'image', mime: 'image/jpeg', chunks: 1 } };
  assert.equal((await call('POST', 'questions', { ...q1, by: ' ' }, F())).status, 400, 'friends must give a name');
  for (let i = 0; i < 2; i++) assert.equal((await call('POST', 'questions', q1, F())).status, 200);
  const count = async (by, h) => (await call('GET', 'my-count?by=' + encodeURIComponent(by), undefined, h));
  assert.equal((await count('Sara', {})).status, 401);
  assert.deepEqual((await count(' sara ', F())).data, { count: 1 }); assert.equal((await count('Omar', F())).data.count, 0);
  let list = (await call('GET', 'questions', undefined, A())).data.questions;
  assert.equal(list.length, 1); assert.equal(list[0].status, 'pending');
  assert.equal((await call('POST', 'games', {}, A())).status, 400, 'pending questions are not played');
  assert.equal((await call('POST', 'questions', { ...q1, text: 'hacked' }, F())).status, 200);
  assert.equal((await call('GET', 'questions', undefined, A())).data.questions[0].text, q1.text, 'friends cannot overwrite');
  assert.equal((await call('DELETE', `questions/${q1.id}`, undefined, F())).status, 401);
  // the friend who holds the id can edit; it goes back for approval under the same name
  await call('POST', 'questions', q1, A());
  assert.equal((await call('GET', `questions/${q1.id}`)).status, 401);
  assert.equal((await call('GET', `questions/${q1.id}`, undefined, F())).data.question.correct, 1);
  assert.equal((await call('GET', `questions/${id()}`, undefined, F())).status, 404);
  assert.equal((await call('PUT', `questions/${id()}`, q1, F())).status, 404);
  assert.equal((await call('PUT', `questions/${q1.id}`, { ...q1, text: 'Changed', by: 'Omar' }, F())).status, 200);
  const [ed] = (await call('GET', 'questions', undefined, A())).data.questions;
  assert.deepEqual([ed.text, ed.by, ed.status], ['Changed', 'Sara', 'pending']);
  await call('POST', 'questions', q1, A()); await wait(5);
  await call('POST', 'questions', { id: id(), type: 'sort', text: 'Order', options: ['1', '2', '3', '4'], seconds: 10 }, A()); await wait(5);
  await call('POST', 'questions', { id: id(), type: 'tf', text: 'TF', correct: 1, seconds: 5 }, A());

  // join: 20 phones at once
  const g = (await call('POST', 'games', { shuffle: false, count: 10, live: true }, A())).data;
  assert.equal(g.media.length, 1);
  const P = Array.from({ length: 20 }, (_, i) => ({ pid: id(), name: 'P' + i }));
  const js = await Promise.all(P.map((p) => call('POST', `games/${g.code}/join`, p)));
  assert.ok(js.every((r) => r.status === 200), JSON.stringify(js.map((r) => r.data)));
  assert.equal((await call('POST', `games/${g.code}/join`, { pid: id(), name: 'p3' })).status, 409);
  const host = async () => (await call('GET', `games/${g.code}/host`, undefined, A())).data;
  const me = async (p) => (await call('GET', `games/${g.code}/me?pid=${p.pid}`)).data;
  const act = async (action) => { const h = await host(); return (await call('POST', `games/${g.code}/act`, { action, q: h.q, phase: h.phase }, A())).data; };
  assert.equal((await host()).players.length, 20);
  assert.equal((await call('POST', `games/${g.code}/act`, { action: 'next' }, F())).status, 401);

  // Q1 choice
  let h = await act('next');
  assert.equal(h.phase, 'open', 'answers open with the question'); assert.ok(h.openAt - h.now <= 1500); assert.equal(h.question.correct, undefined); assert.ok(!JSON.stringify(h).includes('SECRETSTORY'));
  assert.equal((await call('POST', `games/${g.code}/answer`, { pid: P[0].pid, q: 0, answer: 0 })).status, 409, 'closed until opened');
  h = await act('open');
  const v = await me(P[0]);
  assert.equal(v.pad.text, q1.text); assert.ok(!/correct|SECRETSTORY/.test(JSON.stringify(v)), 'phones never learn which is right');
  assert.equal(v.photo, 0); const ph = (x, n) => call('GET', `games/${g.code}/photo?pid=${x}&q=${n}`);
  assert.deepEqual((await ph(P[0].pid, 0)).data, bytes); assert.equal((await ph(id(), 0)).status, 404); assert.equal((await ph(P[0].pid, 2)).status, 404);
  assert.deepEqual([...v.pad.options].sort(), ['Ali', 'Omar', 'Sara']);
  await wait(3050);
  const right = v.pad.options.indexOf('Omar'), wrong = v.pad.options.indexOf('Ali');
  const ans = (p, q, answer, elapsed) => call('POST', `games/${g.code}/answer`, { pid: p.pid, q, answer, elapsed });
  assert.equal((await ans(P[0], 0, right, 0)).status, 200);
  assert.equal((await ans(P[2], 0, wrong, 0)).status, 200);
  assert.equal((await ans(P[2], 0, right, 0)).status, 200); // changing is ignored
  assert.equal((await ans(P[3], 0, 9, 0)).status, 400);
  await wait(2500);
  assert.equal((await ans(P[1], 0, right, 0)).status, 200); // claims 0s, server allows 2s at most
  const live = await host(); assert.equal(live.answered.length, 3);
  const nOf = (x) => live.players.find((p) => p.name === x).n; assert.equal(live.picks.find((x) => x.n === nOf('P0')).a, right); assert.equal(live.picks.find((x) => x.n === nOf('P2')).a, wrong);
  const stale = { action: 'reveal', q: 0, phase: 'open' };
  await Promise.all([call('POST', `games/${g.code}/act`, stale, A())]);
  h = (await call('POST', `games/${g.code}/act`, stale, A())).data; // double click
  assert.equal(h.phase, 'reveal'); assert.equal(h.question.options[h.question.correct], 'Omar'); assert.equal(h.question.story, 'SECRETSTORY'); assert.equal(h.question.by, undefined, 'author stays private'); assert.equal(h.picks.length, 3);
  const r0 = await me(P[0]), r1 = await me(P[1]), r2 = await me(P[2]), r3 = await me(P[3]);
  assert.ok(r0.score > r1.score && r1.score >= 500, `${r0.score} > ${r1.score}`); assert.equal(r0.rank, 1);
  assert.equal(r2.score, 0); assert.equal(r3.result.none, true);
  assert.equal(h.winners[0].name, 'P0');

  // Q2 sort with part marks
  await act('next'); await act('next'); h = await act('open'); await wait(3050);
  const o = (await me(P[0])).pad.options, good = ['1', '2', '3', '4'].map((x) => o.indexOf(x));
  await ans(P[4], 1, good, 0); await ans(P[5], 1, [good[1], good[0], good[2], good[3]], 0);
  assert.equal((await ans(P[6], 1, [0, 0, 1, 2], 0)).status, 400);
  await act('reveal');
  assert.equal((await me(P[4])).result.share, 1); assert.equal((await me(P[5])).result.share, 0.5);

  // kick, then Q3 true/false to the end
  await call('POST', `games/${g.code}/act`, { action: 'kick', n: h.players.find((p) => p.name === 'P19').n }, A());
  assert.equal((await me(P[19])).phase, 'gone');
  await act('next'); await act('next'); await act('open'); await wait(3050);
  await ans(P[7], 2, 1, 0); await act('reveal');
  assert.equal((await me(P[7])).result.share, 1);
  h = await act('next'); assert.equal(h.phase, 'end'); assert.equal(h.players.length, 19);
  assert.equal((await call('POST', 'games', {}, A())).status, 400, 'played questions do not repeat');
  // normally nobody sees the picks until the answer is out
  const g2 = (await call('POST', 'games', { replay: true }, A())).data, who = id();
  await call('POST', `games/${g2.code}/join`, { pid: who, name: 'Solo' });
  const act2 = (action, x) => call('POST', `games/${g2.code}/act`, { action, q: x.q, phase: x.phase }, A());
  const o2 = (await act2('next', { q: -1, phase: 'lobby' })).data; await wait(1550);
  assert.equal((await call('POST', `games/${g2.code}/answer`, { pid: who, q: 0, answer: o2.question.type === 'sort' ? [0, 1, 2, 3] : 0 })).status, 200);
  const h2 = (await call('GET', `games/${g2.code}/host`, undefined, A())).data; assert.equal(h2.answered.length, 1); assert.equal(h2.picks, undefined);
  assert.equal((await act2('reveal', h2)).data.picks.length, 1);

  // the organiser's own marks
  assert.equal((await call('POST', 'fix', { id: q1.id, fix: { note: 'x' } }, F())).status, 401);
  assert.equal((await call('POST', 'fix', { id: q1.id, fix: { note: 'خطأ' } }, A())).status, 200);
  const marked = async () => (await call('GET', 'questions', undefined, A())).data.questions.find((q) => q.id === q1.id);
  const was = await marked(); assert.equal(was.fix.note, 'خطأ'); assert.equal(was.text, q1.text); assert.ok(was.playedAt);
  assert.equal((await call('GET', `questions/${q1.id}`, undefined, F())).data.question.fix, undefined, 'friends do not see the note');
  await call('POST', 'questions', was, A()); assert.equal((await marked()).fix.note, 'خطأ', 'approving keeps it');
  await call('POST', 'questions', q1, A()); assert.equal((await marked()).fix, undefined, 'editing clears it');

  // undo a test game
  assert.equal((await call('POST', 'unplay', { ids: [q1.id] }, F())).status, 401);
  const before = (await call('GET', 'questions', undefined, A())).data.questions;
  assert.equal((await call('POST', 'unplay', { ids: before.map((q) => q.id) }, A())).data.reset, 3);
  const after = (await call('GET', 'questions', undefined, A())).data.questions;
  assert.deepEqual(after, before.map(({ playedAt, ...q }) => q), 'only the played mark goes');

  // new friend link kills the old one; delete removes media
  await call('POST', 'friend-key', {}, A());
  assert.equal((await call('POST', 'questions', q1, F())).status, 401);
  await call('DELETE', `questions/${q1.id}`, undefined, A());
  assert.equal((await call('GET', `media/${m}/0`, undefined, A())).status, 404);
  console.log('All API checks passed');
} finally { await s.stop(); }
