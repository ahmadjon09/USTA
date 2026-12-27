// Forma xatolari: bo‘sh yuborish, majburiy maydonlar xatosi (field-error), aria-invalid, fokus.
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
  await page.goto(BASE + '/?view=equipment&modal=add', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2500);
  const dialog = page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).first();
  const submit = dialog.locator('button[type="submit"], button').filter({ hasText: /Qabul qilish|Saqlash|Qo‘shish/ }).filter({ visible: true }).last();
  const before = await submit.count();
  if (before) await submit.click().catch(() => {});
  await page.waitForTimeout(800);
  const res = await dialog.evaluate((el) => ({
    fieldErrors: el.querySelectorAll('.field-error').length,
    invalid: el.querySelectorAll('[aria-invalid="true"]').length,
    alertRole: el.querySelectorAll('[role="alert"]').length,
    focusInDialog: !!document.activeElement?.closest('[role="dialog"]'),
    focused: document.activeElement?.getAttribute('name') || document.activeElement?.id || document.activeElement?.tagName,
  })).catch(() => null);
  const toast = await page.locator('.toast').filter({ visible: true }).count();
  await page.screenshot({ path: `docs/screenshots/form-errors-${w}.png` });
  out[w] = { submitFound: before > 0, ...res, toast, errors: errors.length };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
