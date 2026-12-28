// Xodim formasi (Field + native input): bo‘sh yuborish, xato matni, aria-invalid.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const w of [1440, 360]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/?modal=worker', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2500);
  const dialog = page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).first();
  const submit = dialog.locator('button[type="submit"]').first();
  const found = await submit.count();
  if (found) await submit.click().catch(() => {});
  await page.waitForTimeout(800);
  const res = await dialog.evaluate((el) => ({
    fieldErrors: el.querySelectorAll('.field-error').length,
    invalid: el.querySelectorAll('[aria-invalid="true"]').length,
    alertRole: el.querySelectorAll('[role="alert"]').length,
    text: [...el.querySelectorAll('.field-error')].map((n) => n.textContent),
  })).catch(() => null);
  out[w] = { submitFound: found > 0, ...res, errors: errors.length };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
