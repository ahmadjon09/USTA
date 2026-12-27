// Tashkilotlar: filtrdan keyin bo‘sh holat va “tiklash” tugmasi.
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
  await page.goto(BASE + '/?view=organizations', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2500);
  const search = page.locator('input[type="search"], input[type="text"]').filter({ visible: true }).first();
  await search.fill('zzzz-yoq-tashkilot');
  await page.waitForTimeout(500);
  const emptyVisible = await page.locator('.empty-state, [class*="empty"]').filter({ visible: true, hasText: /topilmadi|mos|Mos|moslash|hech/i }).count();
  const reset = page.getByRole('button', { name: /filtr|Фильтр|Tozalash|Сбросить|Tiklash|Reset/i }).filter({ visible: true }).first();
  const hasReset = await reset.count();
  if (hasReset) await reset.click();
  await page.waitForTimeout(500);
  const cards = await page.locator('.card-grid > *').count();
  out[w] = { emptyVisible, hasReset, cardsAfterReset: cards, errors: errors.length };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
