// The add page on a phone that blocks IndexedDB, service workers and caches (iPhone Lockdown Mode).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { start } from './dev-server.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const s = await start(0), b = await chromium.launch(), errors = [];
const post = async (p, body, h) => (await fetch(`${s.url}/api/${p}`, { method: body ? 'POST' : 'GET', headers: h, body: body && JSON.stringify(body) })).json();
try {
  const h = { 'x-admin': (await post('login', { password: 'test' })).token }, { key } = await post('friend-key', null, h);
  const c = await b.newContext(devices['iPhone 13']), p = await c.newPage(); p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { for (const k of ['indexedDB', 'caches']) delete window[k]; delete Navigator.prototype.serviceWorker; });
  await p.goto(`${s.url}/add?k=${key}`); assert.equal(await p.evaluate(() => typeof indexedDB), 'undefined');
  await p.fill('#who', 'Ali'); await p.click('button:text-is("Sign in")');
  const sent = (n) => p.waitForFunction((n) => document.body.innerText.split('Sent ✓').length === n + 1, n);
  await p.fill('#f-text', 'وين؟'); for (const [i, t] of ['المسيله', 'البدع'].entries()) await p.locator('.opt input').nth(i).fill(t);
  await p.click('text=Save question'); await sent(1);
  await p.click('label[for=t-tf]'); await p.fill('#f-text', 'With photo');
  await p.setInputFiles('input[type=file]', new URL('../public/icon-192.png', import.meta.url).pathname); await p.waitForSelector('img.preview'); await p.click('text=Save question'); await sent(2);
  await p.reload(); await sent(2); // the list and Edit survive a refresh
  await p.locator('.row:has-text("With photo") >> button:text-is("Edit")').click(); await p.waitForSelector('img.preview'); await p.fill('#f-text', 'With photo 2'); await p.click('text=Save changes'); await p.waitForSelector('.row:has-text("With photo 2") >> text=Sent ✓');
  await c.setOffline(true); await p.click('label[for=t-tf]'); await p.fill('#f-text', 'Offline one'); await p.click('text=Save question'); await p.waitForSelector('text=Waiting for internet'); await c.setOffline(false); await sent(3);
  const { questions } = await post('questions', null, h);
  assert.deepEqual(questions.map((q) => q.text).sort(), ['Offline one', 'With photo 2', 'وين؟']); assert.deepEqual(errors, []);
  console.log('Lockdown Mode checks passed');
} finally { await b.close(); await s.stop(); }
