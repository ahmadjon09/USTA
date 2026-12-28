// Eksport xatosi: qurilma ma’lumoti so‘rovi 500 bo‘lsa, xato ko‘rinadi, tugma qayta yoqiladi (360/1440).
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const w of [360, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state, acceptDownloads: true });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/?modal=export', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(1800);
  await page.route('**/api/export**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"fail"}' }));
  const dialog = page.locator('[role="dialog"][aria-modal="true"]').first();
  const btn = dialog.locator('button.button-primary').first();
  await btn.click().catch(() => {});
  await page.waitForTimeout(2500);
  const r = {
    toastError: await page.locator('.toast-error').count(),
    formError: await dialog.locator('.form-error').count(),
    buttonEnabled: await btn.isEnabled().catch(() => null),
    busyLeft: await dialog.locator('[aria-busy="true"]').count(),
    btnText: await btn.textContent({ timeout: 2000 }).catch(() => null),
    errors: errors.length,
  };
  out[w] = r;
  await ctx.close();
}
console.log(JSON.stringify(out)); await browser.close();
