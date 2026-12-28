// Tahrirlash modali: birinchi so‘rov xato bersa, xato xabari va “qayta urinish” chiqadi; qayta urinishda forma ochiladi.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: state });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const listUrl = BASE + '/?view=equipment';
await page.goto(listUrl, { waitUntil: 'load', timeout: 90000 });
await page.waitForTimeout(2000);
const id = await page.evaluate(async () => { const r = await fetch('/api/equipment?pageSize=1'); const j = await r.json(); return j.items?.[0]?.id ?? null; });
let fail = true;
await page.route('**/api/equipment/' + id, (route) => {
  if (fail) { fail = false; return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'SERVER_ERROR', message: 'Test xatosi' }) }); }
  return route.continue();
});
await page.goto(`${BASE}/?view=equipment&modal=edit&id=${id}`, { waitUntil: 'load', timeout: 90000 });
await page.waitForSelector('[role="alert"]', { timeout: 15000 }).catch(() => {});
const alertText = await page.locator('.table-error').first().innerText().catch(() => 'NONE');
const retry = page.getByRole('button', { name: /Qayta|Повтор|Qayta urin|Retry/i }).filter({ visible: true }).first();
const hasRetry = await retry.count();
if (hasRetry) await retry.click();
await page.waitForTimeout(2000);
const formOpen = await page.locator('form').filter({ visible: true }).count();
console.log(JSON.stringify({ id: !!id, alertText: alertText.slice(0, 80), hasRetry, formOpenAfterRetry: formOpen, errors: errors.length }));
await browser.close();
