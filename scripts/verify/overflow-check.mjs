// Gorizontal siljish tekshiruvi: asosiy sahifalar, 360 va 1440 px.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const ROUTES = ['/?view=equipment', '/?view=organizations', '/?view=team', '/?view=reports', '/?view=settings', '/crm'];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const w of [360, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
  for (const route of ROUTES) {
    const page = await ctx.newPage();
    await page.goto(BASE + route, { waitUntil: 'load', timeout: 90000 });
    await page.waitForTimeout(1500);
    out[`${w}${route}`] = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (route === '/?view=equipment') await page.screenshot({ path: `docs/screenshots/targets-equipment-${w}.png` });
    await page.close();
  }
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
