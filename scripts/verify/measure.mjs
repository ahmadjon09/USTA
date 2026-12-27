// Ölchov (CHROME_PATH bilan ishga tushiring)
// Ölchov: sahifa bo'yicha so'rovlar, JS/CSS baytlari (tana uzunligi), yuklanish vaqti, konsol xatolari.
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const BASE = 'http://localhost:3000';
const OUT = process.argv[2] ?? '/tmp/chr/measure.json';
const ROUTES = (process.argv[3] ?? '/,/?view=equipment,/?view=organizations,/?view=team,/?view=reports,/?view=settings,/crm,/login,/topics/').split(',');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox','--disable-gpu'], headless: true });
const seed = await browser.newContext();
const login = await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
if (!login.ok()) console.log('login status ' + login.status() + ' (anonymous run)');
const state = login.ok() ? await seed.storageState() : undefined; await seed.close();
const results = [];
for (const route of ROUTES) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: state });
  const page = await ctx.newPage();
  const reqs = []; const errors = []; let jsBytes = 0, cssBytes = 0;
  const pending = [];
  page.on('requestfinished', (r) => pending.push(r.response().then(async (res) => {
    if (!res) return; const url = res.url().replace(BASE, ''); const t = res.request().resourceType();
    reqs.push({ url, status: res.status(), type: t });
    if (t === 'script' || t === 'stylesheet') { const b = await res.body().catch(() => Buffer.alloc(0)); if (t === 'script') jsBytes += b.length; else cssBytes += b.length; }
  })));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message.slice(0, 160)));
  const t0 = Date.now();
  await page.goto(BASE + route, { waitUntil: 'load', timeout: 60000 }).catch((e) => errors.push('GOTO ' + e.message.slice(0, 120)));
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  const loadMs = Date.now() - t0;
  await Promise.all(pending);
  const api = reqs.filter((r) => r.url.startsWith('/api/'));
  results.push({ route, requests: reqs.length, apiRequests: api.length, apiEndpoints: [...new Set(api.map((r) => r.url.split('?')[0]))], jsKiB: +(jsBytes / 1024).toFixed(1), cssKiB: +(cssBytes / 1024).toFixed(1), loadMs, errors: errors.slice(0, 4) });
  await ctx.close();
}
await browser.close();
writeFileSync(OUT, JSON.stringify(results, null, 2));
for (const r of results) console.log(`${r.route.padEnd(22)} req=${String(r.requests).padStart(3)} api=${r.apiRequests} js=${r.jsKiB}KiB css=${r.cssKiB}KiB load=${r.loadMs}ms err=${r.errors.length}`);
