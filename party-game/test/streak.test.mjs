import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID as id } from 'node:crypto';
import { start } from './dev-server.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const s = await start(0), b = await chromium.launch(), out = process.argv[2];
let h = {};
const call = async (m, p, body) => (await fetch(`${s.url}/api/${p}`, { method: m, headers: h, body: body && JSON.stringify(body) })).json();
try {
  h = { 'x-admin': (await call('POST', 'login', { password: 'test' })).token };
  for (let i = 0; i < 7; i++) await call('POST', 'questions', { id: id(), type: 'tf', text: 'Q' + i, correct: 0, seconds: 120 });
  const { code } = await call('POST', 'games', { count: 7 });
  const c = await b.newContext(devices['iPhone 13']), p = await c.newPage(); await p.goto(`${s.url}/?c=${code}`); await p.fill('#n', 'نورة'); await p.click('button:text-is("Join")'); await p.waitForSelector('text=You’re in');
  const pid = await p.evaluate(() => localStorage.getItem('pid'));
  const act = async (action) => { const v = await call('GET', `games/${code}/host`); return call('POST', `games/${code}/act`, { action, q: v.q, phase: v.phase }); };
  const plays = [0, 0, 0, 0, 0, 1, 0], got = []; // five right, a miss, then right again
  for (const [i, a] of plays.entries()) {
    await act('next'); await act('open'); await new Promise((r) => setTimeout(r, 3050));
    await call('POST', `games/${code}/answer`, { pid, q: i, answer: a, elapsed: 0 }); await act('reveal');
    got.push((await call('GET', `games/${code}/me?pid=${pid}`)).result);
    if (i === 2) await p.waitForSelector('text=Your next right answer is worth 1.15x');
    if (i === 3) { await p.waitForSelector('text=/Includes .* streak bonus/'); if (out) await p.screenshot({ path: out + '/phone-streak.png' }); }
    const v = await act('next');
    if (i === 3 && out) { const d = await b.newPage({ viewport: { width: 1440, height: 810 } }); await d.addInitScript(([t, c]) => { localStorage.setItem('admin', t); localStorage.setItem('hostCode', c); }, [h['x-admin'], code]); await d.goto(s.url + '/host'); await d.waitForSelector('text=4 in a row'); await d.waitForTimeout(500); await d.screenshot({ path: out + '/host-streak.png' }); await d.close(); }
    if (i === 6) assert.equal(v.players[0].score, got.reduce((n, r) => n + r.points, 0));
  }
  assert.deepEqual(got.map((r) => r.streak), [1, 2, 3, 4, 5, 0, 1]);
  assert.deepEqual(got.map((r) => r.bonus > 0), [false, false, false, true, true, false, false]);
  for (const r of [got[3], got[4]]) assert.ok(Math.abs(r.points / (r.points - r.bonus) - 1.15) < 0.002, JSON.stringify(r));
  console.log('Streak checks passed', got.map((r) => r.points).join(' '));
} finally { await b.close(); await s.stop(); }
