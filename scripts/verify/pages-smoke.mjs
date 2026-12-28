// Marshrut va modal tutun-tekshiruvi: 360/768/1440 × açık/tun.
// Har sahifada: sahifa xatosi, konsol xatosi, gorizontal siljish, 44 px dan kichik tugma/havola, bo‘sh sahifa.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const ROUTES = [
  ['overview', '/'],
  ['equipment', '/?view=equipment'],
  ['organizations', '/?view=organizations'],
  ['team', '/?view=team'],
  ['reports', '/?view=reports'],
  ['settings', '/?view=settings'],
  ['statistics', '/?view=statistics'],
  ['crm', '/crm'],
  ['topics', '/topics/'],
];
const MODALS = ['add', 'profile', 'password', 'scan', 'export', 'worker', 'notifications', 'help', 'organization'];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const results = {};
const SCHEMES = (process.env.SCHEMES || 'light,dark').split(',');
const WIDTHS = (process.env.WIDTHS || '360,768,1440').split(',').map(Number);
for (const scheme of SCHEMES) for (const w of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state, colorScheme: scheme });
  const page = await ctx.newPage();
  const check = async (key, url) => {
    const errors = [];
    const onErr = (e) => errors.push(e.message);
    const onConsole = (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 120)); };
    page.on('pageerror', onErr); page.on('console', onConsole);
    await page.goto(BASE + url, { waitUntil: 'load', timeout: 90000 }).catch((e) => errors.push('goto: ' + e.message.slice(0, 80)));
    await page.waitForTimeout(1800);
    const m = await page.evaluate(() => {
      const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && r.right > 0 && r.left < innerWidth; };
      const els = [...document.querySelectorAll('button, a[href], [role="button"], [role="tab"]')];
      const small = els.filter((el) => {
        const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
        const shown = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0 &&
          r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight && !el.closest('nextjs-portal');
        return shown && (r.width < 44 || r.height < 44);
      }).length;
      return {
        overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        textLen: document.body.innerText.trim().length,
        small,
      };
    });
    page.off('pageerror', onErr); page.off('console', onConsole);
    return { ...m, errors: errors.filter((e) => !/Download the React DevTools|Fast Refresh|\[HMR\]|Next.js/.test(e)).length, sample: errors.slice(0, 2) };
  };
  for (const [key, url] of ROUTES) results[`${scheme}/${w}/${key}`] = await check(key, url);
  for (const m of MODALS) results[`${scheme}/${w}/modal:${m}`] = await check(m, `/?modal=${m}`);
  await ctx.close();
}
console.log(JSON.stringify(results));
await browser.close();
