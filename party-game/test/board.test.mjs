// The scoreboard shows every player without anything running off the screen.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID as id } from 'node:crypto';
import { start } from './dev-server.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const s = await start(0), b = await chromium.launch(), out = process.argv[2];
let h = {};
const call = async (m, p, body) => (await fetch(`${s.url}/api/${p}`, { method: m, headers: h, body: body && JSON.stringify(body) })).json();
try {
  h = { 'x-admin': (await call('POST', 'login', { password: 'test' })).token };
  await call('POST', 'questions', { id: id(), type: 'tf', text: 'Q', correct: 0, seconds: 20 });
  await call('POST', 'questions', { id: id(), type: 'tf', text: 'Q2', correct: 0, seconds: 20 });
  for (const n of [8, 9, 20, 39, 60]) {
    const { code } = await call('POST', 'games', { count: 2, replay: true });
    await Promise.all(Array.from({ length: n }, (_, i) => call('POST', `games/${code}/join`, { pid: id(), name: i % 3 ? `Player name ${i}` : `عبدالله ${i}` })));
    for (const [action, q, phase] of [['next', -1, 'lobby'], ['open', 0, 'show'], ['reveal', 0, 'open'], ['next', 0, 'reveal']]) await call('POST', `games/${code}/act`, { action, q, phase });
    for (const [width, height] of [[1440, 810], [1280, 640], [1920, 1080]]) {
      const c = await b.newContext({ viewport: { width, height } }), d = await c.newPage();
      await d.route('**/host', async (r) => { if (!r.request().url().includes('/api/')) return r.continue(); const x = await r.fetch(), j = await x.json(); j.players.forEach((p, i) => { p.score = 9000 - i * 131; p.gained = 1150; p.streak = i % 4 ? 0 : 5; }); await r.fulfill({ json: j }); });
      await d.addInitScript(([t, c]) => { localStorage.setItem('admin', t); localStorage.setItem('hostCode', c); }, [h['x-admin'], code]);
      await d.goto(s.url + '/host'); await d.waitForSelector('.board'); await d.waitForTimeout(450);
      const bad = await d.evaluate(() => { const st = document.querySelector('.stage').getBoundingClientRect(), t = document.querySelector('.qtext').getBoundingClientRect(); return [...document.querySelectorAll('.board li')].filter((l) => { const r = l.getBoundingClientRect(); return r.bottom > st.bottom || r.top < t.bottom || r.right > st.right || r.left < st.left || l.scrollWidth > l.clientWidth + 1; }).length; });
      assert.equal(await d.locator('.board li').count(), n);
      assert.equal(bad, 0, `${n} players at ${width}x${height}: ${bad} rows do not fit`);
      if (out && width === 1440) await d.screenshot({ path: `${out}/board-${n}.png` });
      await c.close();
    }
  }
  console.log('Scoreboard checks passed');
} finally { await b.close(); await s.stop(); }
