// Forma maydonlari: balandlik (>=44 px), placeholder shrifti (>=12 px), fokus halqasi rangi.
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
  await page.goto(BASE + '/?view=equipment&modal=add', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2500);
  const dialog = page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).first();
  const info = await dialog.locator('.field input:visible, .field select:visible, .field textarea:visible').evaluateAll((els) =>
    els.map((el) => ({ cls: el.className.toString().slice(0,40), id: el.id,
      tag: el.tagName, h: Math.round(el.getBoundingClientRect().height),
      ph: el.placeholder ? getComputedStyle(el, '::placeholder').fontSize : null,
    })),
  );
  const wrap = await dialog.locator('.phone-field').first().evaluate((el) => Math.round(el.getBoundingClientRect().height));
  const small = info.filter((i) => i.h < 44).length;
  const smallPh = info.filter((i) => i.ph && parseFloat(i.ph) < 12).length;
  out[w] = { fields: info.length, underHeight44: small, phoneWrapperHeight: wrap, placeholderUnder12px: smallPh, odd: info.filter((i) => i.h < 44 || (i.ph && parseFloat(i.ph) < 12)) };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
