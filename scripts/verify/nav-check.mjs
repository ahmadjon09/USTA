// Navigatsiya: pastki tab-bar va yon panel elementlari o‘lchami, yorliqlari, joriy sahifa belgisi.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const w of [360, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
  const page = await ctx.newPage();
  await page.goto(BASE + '/?view=equipment', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2000);
  const items = await page.evaluate(() => {
    const roots = [document.querySelector('.mobile-tabbar'), document.querySelector('.sidebar')].filter(Boolean);
    const list = [];
    for (const root of roots) {
      const cs = getComputedStyle(root);
      if (cs.display === 'none') continue;
      for (const el of root.querySelectorAll('a, button')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right <= 0 || r.left >= window.innerWidth || r.bottom <= 0 || r.top >= window.innerHeight) continue;
        list.push({ root: root.className.split(' ')[0], h: Math.round(r.height), w: Math.round(r.width), label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), current: el.getAttribute('aria-current') });
      }
    }
    return list;
  });
  const small = items.filter((i) => i.h < 44 || i.w < 44);
  const noLabel = items.filter((i) => !i.label);
  const current = items.filter((i) => i.current).length;
  out[w] = { navItems: items.length, under44: small.length, unlabelled: noLabel.length, currentMarked: current, sample: small.slice(0, 6) };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
