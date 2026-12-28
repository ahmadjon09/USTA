// Server xatosi in’ektsiyasi: /api/ so‘rovlariga 500 qaytariladi; dashboard va tashkilotlar sahifasi nima ko‘rsatishini tekshiradi.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const [name, url] of [['overview', '/'], ['organizations', '/?view=organizations']]) {
  for (const w of [1440, 360]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let injected = 0;
    await page.route(/\/api\/(?!auth)/, (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      injected++;
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server"}' });
    });
    await page.goto(BASE + url, { waitUntil: 'load', timeout: 90000 });
    await page.waitForTimeout(3000);
    const body = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300));
    const shot = `docs/screenshots/server-error-${name}-${w}.png`;
    await page.screenshot({ path: shot });
    out[`${name}/${w}`] = { injected, pageErrors: errors.length, text: body, shot };
    await ctx.close();
  }
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
