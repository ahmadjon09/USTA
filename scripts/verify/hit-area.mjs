// Ko‘rinadigan kichik tugmalar (sahifalash, taklif chiplari): markazdan ±20 px nuqtada bosish shu tugmaga tushadimi (44 px bosish sohasi).
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const [name, url, sel] of [['pagination', '/?view=overview', '.pagination-page, .pagination-arrow'], ['chips', '/?modal=add', '.accessory-suggestion']]) {
  for (const w of [360, 1440]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
    const page = await ctx.newPage();
    await page.goto(BASE + url, { waitUntil: 'load', timeout: 90000 });
    await page.waitForTimeout(2000);
    out[`${name}/${w}`] = await page.evaluate((sel) => {
      const els = [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().height > 0 && !e.disabled).slice(0, 12);
      let ok = 0, miss = [];
      for (const el of els) {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        for (const dy of [-20, 20]) {
          const y = r.top + r.height / 2 + dy;
          if (y < 0 || y > innerHeight) { ok++; continue; }
          const hit = document.elementFromPoint(x, y);
          if (hit && (hit === el || el.contains(hit))) ok++; else miss.push((el.textContent || '').trim().slice(0, 12) + ' dy' + dy + ' -> ' + (hit?.tagName || 'null'));
        }
      }
      return { checked: els.length * 2, ok, miss: miss.slice(0, 5) };
    }, sel);
    await ctx.close();
  }
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
