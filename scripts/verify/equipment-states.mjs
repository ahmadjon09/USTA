// Qurilmalar jadvali holatlari: bo‘sh (qidiruv natijasi yo‘q), yuklanmoqda (sekin javob), xato + qayta urinish.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const w of [360, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let firstLoadRequests = 0;
  page.on('request', (r) => { if (r.url().includes('/api/equipment?')) firstLoadRequests++; });
  const rows = () => page.locator('.equipment-table tbody tr').count();
  const search = page.locator('.search-input input');
  await page.goto(BASE + '/?view=equipment', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(1800);
  const r = { firstLoadRequests, rowsStart: await rows() };
  // 1) bo‘sh natija
  await search.fill('zzqxw-yoq');
  await page.waitForTimeout(1200);
  r.emptyShown = await page.locator('.empty-state').filter({ hasText: /topilmadi|Не найдено|not found|Natija/i }).count();
  const clear = page.locator('.empty-state button');
  r.clearButton = await clear.count();
  if (r.clearButton) { await clear.first().click(); await page.waitForTimeout(1200); }
  r.rowsAfterClear = await rows();
  r.searchAfterClear = await search.inputValue();
  // 2) yuklanmoqda: javob kechiksin
  let slow = true;
  await page.route('**/api/equipment?*', async (route) => {
    if (slow) { slow = false; await new Promise((res) => setTimeout(res, 2500)); }
    await route.continue();
  });
  await search.fill('a');
  await page.waitForTimeout(600);
  r.loadingShown = (await page.locator('.loading-panel[role="status"]').count()) + (await page.locator('.table-scroll.is-loading').count());
  r.isLoadingClass = await page.locator('.table-scroll.is-loading').count();
  await page.waitForTimeout(3000);
  r.loadingGone = (await page.locator('.loading-panel').count()) === 0;
  await page.unroute('**/api/equipment?*');
  // 3) xato + qayta urinish
  let fail = true;
  await page.route('**/api/equipment?*', async (route) => {
    if (fail) { fail = false; return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"fail"}' }); }
    return route.continue();
  });
  await search.fill('b');
  await page.waitForTimeout(1500);
  r.errorShown = await page.locator('.table-error').count();
  r.errorHasRetry = await page.locator('.table-error button').count();
  if (r.errorHasRetry) { await page.locator('.table-error button').first().click(); await page.waitForTimeout(1500); }
  r.rowsAfterRetry = await rows();
  await page.unroute('**/api/equipment?*');
  r.errors = errors.length;
  out[w] = r;
  await ctx.close();
}
console.log(JSON.stringify(out)); await browser.close();
