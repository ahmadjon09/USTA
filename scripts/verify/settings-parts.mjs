// Sozlamalar: ehtiyot qismlar bo‘limi ko‘rinadi, konsol/sahifa xatosi yo‘q.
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
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/?view=settings&tab=workspace', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(3000);
  const parts = await page.locator('.spare-part-empty, .spare-part-list, .spare-part-note, [class*="spare"]').filter({ visible: true }).count();
  out[w] = { sparePartBlocks: parts, errors: errors.filter((e) => !/Security|Next\.js|hydrat/i.test(e)).length };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
