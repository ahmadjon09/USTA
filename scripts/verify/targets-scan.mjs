// Barcha asosiy sahifalarda ko‘rinadigan tugma/havolalarni o‘lchaydi (44 px dan kichiklar).
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const ROUTES = ['/?view=equipment', '/?view=organizations', '/?view=team', '/?view=reports', '/?view=settings', '/?view=settings&tab=workspace', '/crm'];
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
    await page.waitForTimeout(1800);
    const res = await page.evaluate(() => {
      const els = [...document.querySelectorAll('button, a[href], [role="button"], [role="tab"]')];
      const vis = els.filter((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0 &&
          r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight && !el.closest('nextjs-portal');
      });
      const small = vis.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width < 44 || r.height < 44;
      });
      const unnamed = vis.filter((el) => !((el.getAttribute('aria-label') || el.textContent || el.title || '').trim()));
      return { total: vis.length, small: small.length, unnamed: unnamed.length, byClass: Object.entries(small.reduce((acc, el) => { const k = el.tagName + '.' + (el.className?.baseVal ?? el.className).toString().split(' ').filter((c) => !c.includes('__')).slice(0, 2).join('.'); acc[k] = (acc[k] || 0) + 1; return acc; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 12) };
    });
    out[`${w}${route}`] = res;
    await page.close();
  }
  await ctx.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
