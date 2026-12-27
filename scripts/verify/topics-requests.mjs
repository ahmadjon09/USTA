// Topics so‘rovlarini sanaydi: 40 soniya bo‘sh turish + 3 marta fokus. Natija: /api/topics so‘rovlari soni.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: state });
const page = await ctx.newPage();
await page.goto(BASE + '/topics/', { waitUntil: 'load', timeout: 90000 });
await page.waitForSelector('.message-card, .district-row, [data-pane]', { timeout: 60000 }).catch(() => {});
let topics = 0;
page.on('request', (r) => { if (r.url().includes('/api/topics')) topics++; });
const start = topics;
for (let i = 0; i < 3; i++) {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(3000);
}
await page.waitForTimeout(40000 - 9000);
const total = topics - start;
console.log(JSON.stringify({ windowSeconds: 40, focusEvents: 3, apiTopicsRequests: total }));
await browser.close();
