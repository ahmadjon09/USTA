// Kirish sahifasi (anonim): nishon o‘lchami, gorizontal siljish, konsol xatosi, skrinshot.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const out = {};
for (const w of [360, 768, 1440]) {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
    await ctx.addInitScript((t) => localStorage.setItem('xolt.preferences.v1', JSON.stringify({ theme: t })), theme);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(BASE + '/login', { waitUntil: 'load', timeout: 90000 });
    await page.waitForTimeout(1500);
    const res = await page.evaluate(() => {
      const els = [...document.querySelectorAll('button, a[href], input, select')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
      });
      const small = els.filter((el) => { const r = el.getBoundingClientRect(); return r.width < 44 || r.height < 44; });
      return { controls: els.length, small: small.length, smallSample: small.slice(0, 3).map((el) => `${el.tagName} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)} ${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 18)}`), overflow: document.documentElement.scrollWidth - innerWidth };
    });
    await page.screenshot({ path: `docs/screenshots/login-${w}-${theme}.png` });
    out[`${w}-${theme}`] = { ...res, errors: errors.length };
    await ctx.close();
  }
}
console.log(JSON.stringify(out));
await browser.close();
