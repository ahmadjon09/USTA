// Topics qorong‘i rejimini suratga oladi va .feed fonini tekshiradi.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
for (const w of [360, 768, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state, colorScheme: 'dark' });
  await ctx.addInitScript(() => localStorage.setItem('xolt.preferences.v1', JSON.stringify({ theme: 'dark' })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/topics/?district=namangan-shahri&organization=050eef91-6043-478e-8c22-c0769e9c42cd', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(4000);
  const info = await page.evaluate(() => {
    const feed = document.querySelector('.thread');
    const title = document.querySelector('.bubble-title');
    const bg = feed ? getComputedStyle(feed).backgroundColor : null;
    const color = title ? getComputedStyle(title).color : null;
    return { theme: document.documentElement.dataset.theme, feedBg: bg, titleColor: color };
  });
  console.log(w, JSON.stringify(info), 'errors', errors.length);
  await page.screenshot({ path: `docs/screenshots/topics-${w}-dark.png` });
  await ctx.close();
}
await browser.close();
