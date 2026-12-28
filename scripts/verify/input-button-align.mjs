// Maydon ichidagi tugmalar (ko‘z belgisi, AI tugmasi va h.k.) markazlanishi: tugma va maydon markazlari orasidagi farq, px.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const measure = (page) => page.evaluate(() => {
  const out = [];
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  // Maydon ichida joylashgan tugmalar: tugma o‘z ota elementi (maydon o‘rami) ichida.
  for (const btn of document.querySelectorAll('button, [role="button"]')) {
    if (!shown(btn)) continue;
    const wrap = btn.parentElement;
    const input = wrap?.querySelector('input:not([type="hidden"]), select, textarea');
    if (!input || !shown(input)) continue;
    const b = btn.getBoundingClientRect(), i = input.getBoundingClientRect();
    const dy = Math.round((b.top + b.height / 2) - (i.top + i.height / 2));
    const dxRight = Math.round(i.right - b.right);
    if (Math.abs(dy) > 1 || (dxRight > 16)) {
      out.push({ btn: (btn.getAttribute('aria-label') || btn.textContent || '').trim().slice(0, 30), cls: btn.className.toString().slice(0, 40), dy, gapRight: dxRight, h: Math.round(b.height), inputH: Math.round(i.height) });
    }
  }
  return out;
});
const pages = [['login', '/login'], ['settings', '/?view=settings']];
const out = {};
const widths = (process.env.WIDTHS || '360,1440').split(',').map(Number);
for (const scheme of ['light', 'dark']) for (const w of widths) for (const [name, url] of pages) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: name === 'login' ? undefined : state, colorScheme: scheme });
  const page = await ctx.newPage();
  await page.goto(BASE + url, { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2000);
  out[`${scheme}/${w}/${name}`] = await measure(page);
  await ctx.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
