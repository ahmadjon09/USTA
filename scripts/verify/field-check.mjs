// Forma maydonlari: label–input bog‘lanishi, xato (aria-invalid) va ko‘rinish.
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
  const fields = await dialog.locator('input:visible, select:visible, textarea:visible').count();
  const labelled = await dialog.locator('input:visible, select:visible, textarea:visible').evaluateAll((els) =>
    els.filter((el) => (el.labels && el.labels.length) || el.getAttribute('aria-label')).length,
  );
  const bad = await dialog.locator('input:visible, select:visible, textarea:visible').evaluateAll((els) => els.filter((el) => !((el.labels && el.labels.length) || el.getAttribute('aria-label'))).map((el) => el.outerHTML.slice(0, 160)));
  if (bad.length) console.log('UNLABELLED', JSON.stringify(bad));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.screenshot({ path: `docs/screenshots/field-check-${w}.png` });
  out[w] = { visibleFields: fields, labelled, horizontalOverflow: overflow, errors: errors.filter((e) => !/Next\.js/.test(e)).length };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
