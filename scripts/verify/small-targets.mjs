// 44 px dan kichik ko‘rinadigan tugma/havolalarni sinf va matn bo‘yicha ro‘yxatlash (tuzatish uchun).
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const w = Number(process.env.W || 1440);
const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
const page = await ctx.newPage();
const targets = (process.env.TARGETS || '/?modal=export,/?modal=add,/?modal=profile,/topics/,/?modal=help').split(',');
for (const url of targets) {
  await page.goto(BASE + url, { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(1800);
  const list = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button, a[href], [role="button"], [role="tab"]')];
    return els.filter((el) => {
      const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      const shown = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0 &&
        r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight && !el.closest('nextjs-portal');
      return shown && (r.width < 44 || r.height < 44);
    }).slice(0, 12).map((el) => `${el.tagName}.${String(el.className.baseVal ?? el.className).split(' ').slice(0, 3).join('.')} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
  });
  console.log(url, JSON.stringify(list));
}
await browser.close();
