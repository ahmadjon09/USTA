// Mavzu almashtirgichni tekshiradi: bosilganda sozlama va <html data-theme> o‘zgaradi.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const [name, width] of [['desktop', 1440], ['mobile', 360]]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, storageState: state });
  await ctx.addInitScript(() => localStorage.setItem('xolt.preferences.v1', JSON.stringify({ theme: 'system' })));
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('[data-testid="theme-switch"]', { timeout: 60000 });
  const steps = [];
  for (let i = 0; i < 3; i++) {
    const choice = await page.getAttribute('[data-testid="theme-switch"]', 'data-theme-choice');
    const dataTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    steps.push({ choice, dataTheme });
    await page.click('[data-testid="theme-switch"]');
    await page.waitForTimeout(150);
  }
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('xolt.preferences.v1')).theme);
  out[name] = { steps, savedAfterThree: saved };
  await ctx.close();
}
// Kirish sahifasi
const anon = await browser.newContext({ viewport: { width: 360, height: 800 } });
const lp = await anon.newPage();
await lp.goto(BASE + '/login', { waitUntil: 'load', timeout: 90000 });
await lp.waitForSelector('[data-testid="theme-switch"]', { timeout: 60000 });
await lp.screenshot({ path: 'docs/screenshots/login-360-theme-switch.png' });
out.login = { switchVisible: await lp.isVisible('[data-testid="theme-switch"]') };
await browser.close();
console.log(JSON.stringify(out, null, 2));
