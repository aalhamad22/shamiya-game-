// Browser run-through. Usage: node test/e2e.mjs [folder for screenshots]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { start } from './dev-server.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] || mkdtempSync(tmpdir() + '/shots-');
const s = process.env.BASE_URL ? { url: process.env.BASE_URL, async stop() {} } : await start(0);
const PW = process.env.ADMIN_PASSWORD || 'test';
const b = await chromium.launch(), errors = [];
const watch = (p, n) => { p.on('pageerror', (e) => errors.push(n + ': ' + e.message)); return p; };
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });
try {
  // a sample photo and video
  const rec = await b.newContext({ recordVideo: { dir: out, size: { width: 320, height: 180 } }, viewport: { width: 640, height: 900 } });
  const rp = await rec.newPage(); await rp.setContent('<body style="background:linear-gradient(teal,orange);font:120px sans-serif">😀'); await rp.waitForTimeout(1500); await rp.screenshot({ path: out + '/photo-src.png' }); await rec.close();
  const video = { name: 'v.webm', mimeType: 'video/webm', buffer: readFileSync(`${out}/${readdirSync(out).find((f) => f.endsWith('.webm'))}`) };

  const desk = await b.newContext({ viewport: { width: 1440, height: 810 }, acceptDownloads: false });
  const admin = watch(await desk.newPage(), 'admin'); admin.on('dialog', (d) => d.accept());
  await admin.goto(s.url + '/admin'); await admin.fill('#pw', PW); await admin.click('text=Sign in');
  const link = await admin.inputValue('[aria-label="Link for friends"]');

  // friend on a plane
  const fc = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
  const f = watch(await fc.newPage(), 'friend');
  await f.goto(link); await f.evaluate(() => navigator.serviceWorker.ready); await f.waitForTimeout(500);
  await fc.setOffline(true); await f.goto(link);
  await f.waitForSelector('#who'); assert.equal(await f.locator('#f-text').count(), 0, 'name comes first'); await f.click('text=Sign in >> nth=-1'); await f.waitForSelector('text=Type your name first');
  await shot(f, 'add-signin'); await f.fill('#who', 'Sara'); await f.click('button:text-is("Sign in")'); await f.waitForSelector('text=Signed in as Sara');
  await f.fill('#f-text', 'من هذا الشخص في رحلة البحر؟'); await f.setInputFiles('input[type=file]', out + '/photo-src.png'); await f.waitForSelector('.preview');
  for (const [i, t] of ['Bader', 'Fahad', 'Yousef', 'Nasser'].entries()) await f.locator('.opt input').nth(i).fill(t);
  await f.locator('.mark').nth(2).click(); await f.fill('#f-story', 'He fell off the boat ten minutes later.');
  await shot(f, 'add-phone'); await f.click('text=Save question'); await f.waitForSelector('text=Waiting for internet');
  await f.click('label[for=t-sort]'); await f.fill('#f-text', 'Put these trips in order, oldest first');
  for (const [i, t] of ['Istanbul', 'London', 'Tbilisi', 'Bali'].entries()) await f.locator('.opt input').nth(i).fill(t);
  await f.click('text=Save question'); await f.waitForFunction(() => document.body.innerText.split('Waiting for internet').length === 3);
  await f.reload(); await f.waitForFunction(() => document.body.innerText.split('Waiting for internet').length === 3); // survives reload offline
  await f.waitForSelector('text=You have added 0 questions, and 2 waiting to send'); await shot(f, 'add-offline');
  // fix an unsent question while still offline; its photo must survive
  await f.locator('.row:has-text("رحلة") >> button:text-is("Edit")').click(); await f.waitForSelector('text=Edit your question'); await f.waitForSelector('img.preview');
  await f.locator('.opt input').nth(3).fill('Salem'); await f.click('text=Save changes'); await f.waitForSelector('text=Changes saved.');
  await fc.setOffline(false); await f.waitForFunction(() => document.body.innerText.split('Sent ✓').length === 3); await f.waitForSelector('text=/^You have added 2 questions$/'); await f.evaluate(() => scrollTo(0, 0)); await shot(f, 'add-total');

  // then edit one that was already sent
  await f.locator('.row:has-text("رحلة") >> button:text-is("Edit")').click(); await f.waitForSelector('img.preview'); assert.equal(await f.locator('.opt input').nth(3).inputValue(), 'Salem');
  await shot(f, 'add-edit'); await f.locator('.opt input').nth(3).fill('Nasser'); await f.click('text=Save changes'); await f.waitForSelector('text=Changes saved.');
  await f.waitForFunction(() => document.body.innerText.split('Sent ✓').length === 3);

  // admin approves and adds a true/false with video
  await admin.reload(); await admin.waitForSelector('text=To approve 2'); assert.equal(await admin.locator('text=by Sara').count(), 2); assert.match(await admin.textContent('section:has-text("added by each friend")'), /Sara2/);
  await admin.locator('text=Show photo').click(); await admin.waitForSelector('img.preview'); await shot(admin, 'admin');
  for (let i = 0; i < 2; i++) { await admin.locator('button:text-is("Approve")').first().click(); await admin.waitForSelector(`text=To approve ${1 - i}`); }
  await admin.click('text=Add a question'); await admin.click('label[for=t-tf]'); await admin.fill('#f-text', 'This video was filmed in Kuwait'); await admin.setInputFiles('input[type=file]', video); await admin.waitForSelector('video.preview');
  await admin.click('text=Save question'); await admin.waitForSelector('text=Ready 3');

  // filter by person and copy their questions
  await desk.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: s.url });
  assert.equal(await admin.locator('article').count(), 3); assert.equal(await admin.locator('text=with answers').count(), 0);
  await admin.selectOption('#person', 'sara'); assert.equal(await admin.locator('article').count(), 2); await admin.waitForSelector('text=Ready 2');
  await admin.click('text=Send these 2 with answers'); await admin.waitForSelector('text=Copied');
  const copied = await admin.evaluate(() => navigator.clipboard.readText());
  assert.ok(copied.includes('✅ Yousef') && copied.includes('▫️ Bader') && copied.includes('1) Istanbul') && !copied.includes('filmed in Kuwait'), copied);
  await admin.locator('#person').scrollIntoViewIfNeeded(); await shot(admin, 'admin-person');

  // mark one for fixing; it survives a refresh, and clearing works
  await admin.locator('article:has-text("رحلة") >> button:text-is("Needs a fix")').click(); await admin.locator('article textarea').fill('الجواب الصح بدر'); await admin.waitForSelector('text=Saved ✓'); await admin.waitForSelector('#f-fix:has-text("Needs a fix 1")');
  await admin.waitForTimeout(900); await admin.reload(); await admin.click('#f-fix'); assert.equal(await admin.locator('article').count(), 1); assert.equal(await admin.locator('article textarea').inputValue(), 'الجواب الصح بدر'); await admin.locator('article').scrollIntoViewIfNeeded(); await shot(admin, 'admin-fix');
  await admin.click('text=tap to clear'); await admin.waitForSelector('#f-fix:has-text("Needs a fix 0")'); await admin.click('#f-all');

  // game, in the order added
  const host = watch(await desk.newPage(), 'host'); await host.goto(s.url + '/host');
  await host.uncheck('input[type=checkbox] >> nth=0'); await host.check('label:has-text("Show who chose what") input'); await host.click('text=Create game'); await host.waitForSelector('.code');
  const code = await host.textContent('.code');
  const phones = [];
  for (const n of ['Aziz', 'نورة', 'Hamad']) {
    const c = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined }), p = watch(await c.newPage(), n);
    await p.goto(`${s.url}/?c=${code}`); await p.waitForSelector('#n'); if (n === 'Aziz') await shot(p, 'phone-join'); await p.fill('#n', n); await p.click('text=Join >> nth=-1'); await p.waitForSelector('text=You’re in'); phones.push(p);
  }
  await host.waitForSelector('text=3 joined'); await shot(host, 'host-lobby');
  await host.click('text=Start'); await host.waitForSelector('.media img');
  await phones[0].waitForSelector('.ans', { timeout: 15000 }); await host.waitForSelector('.tile'); await host.waitForTimeout(200);
  await shot(phones[0], 'phone-choice'); await shot(host, 'host-open');
  assert.ok((await phones[0].textContent('.pq')).includes('رحلة'), 'question on phone'); assert.ok(await phones[0].$eval('.qpic', async (i) => { await i.decode(); return i.naturalWidth > 0; }), 'photo on phone'); assert.ok(await phones[0].evaluate(() => [...document.querySelectorAll('.ans')].at(-1).getBoundingClientRect().bottom <= innerHeight), 'all answers visible without scrolling');
  await phones[0].click('text=Yousef'); await host.waitForSelector('.tile:has-text("Yousef") .picks >> text=Aziz'); await shot(host, 'host-picks'); await phones[1].reload(); await phones[1].waitForSelector('.ans'); await phones[1].click('text=Yousef'); await phones[2].click('text=Bader');
  await host.waitForSelector('text=Fastest'); await host.waitForTimeout(500); assert.ok(!(await host.textContent('body')).includes('Sara'), 'author hidden on screen'); await shot(host, 'host-reveal');
  await phones[0].waitForSelector('text=Correct!'); await phones[2].waitForSelector('text=Wrong'); await shot(phones[0], 'phone-result');
  await host.click('#go'); await host.waitForSelector('.board'); await host.waitForTimeout(400); await shot(host, 'host-board'); await host.click('#go');
  // sort
  await phones[0].waitForSelector('.ans', { timeout: 15000 });
  for (const t of ['Istanbul', 'London', 'Tbilisi', 'Bali']) await phones[0].click(`.ans:has-text("${t}")`);
  for (const t of ['London', 'Istanbul', 'Tbilisi', 'Bali']) await phones[1].click(`.ans:has-text("${t}")`);
  await shot(phones[0], 'phone-sort'); await phones[0].click('text=Send my order'); await phones[1].click('text=Send my order');
  await host.waitForSelector('text=2 of 3 answered'); await host.click('text=Show the answer'); await host.waitForSelector('.sorted'); await host.waitForSelector('#pickrow >> text=Aziz 4/4'); await host.waitForTimeout(500); await shot(host, 'host-sort'); await phones[1].waitForSelector('text=Partly right'); await phones[2].waitForSelector('text=No answer');
  await host.click('#go'); await host.waitForSelector('.board'); await host.click('#go');
  // video opens answers by itself when it ends
  await host.waitForSelector('video'); await phones[0].waitForSelector('text=Look at the big screen'); await phones[0].waitForSelector('.ans', { timeout: 25000 }); await shot(host, 'host-video');
  for (const p of phones) await p.click('text=True');
  await host.click('#go'); await host.waitForSelector('text=Final result'); if (await host.locator('#go').count()) await host.click('#go'); await host.waitForSelector('text=New game'); await host.waitForTimeout(400); await shot(host, 'host-end');
  await phones[0].waitForSelector('text=You won'); await shot(phones[0], 'phone-end');
  await admin.reload(); await admin.click('button:text-is("Played 3")'); await admin.click('text=Mark 3 as not played'); await admin.waitForSelector('text=Ready 3'); await admin.waitForSelector('text=Played 0');
  assert.deepEqual(errors, []);
  console.log('Browser run-through passed');
} catch (e) { console.log('page errors:', errors); for (const c of b.contexts()) for (const [i, p] of c.pages().entries()) await p.screenshot({ path: `${out}/fail-${b.contexts().indexOf(c)}-${i}.png` }).catch(() => {}); throw e; } finally { await b.close(); await s.stop(); }
