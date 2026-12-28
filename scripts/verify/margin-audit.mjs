// Ko‘rinadigan input/select/textarea/button va ularning `.field` o‘ramining tashqi masofasi (margin) — qiymatlar bo‘yicha guruhlanadi.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const ROUTES = [['login', '/login', false], ['overview', '/', true], ['equipment', '/?view=equipment', true], ['settings', '/?view=settings', true], ['add', '/?modal=add', true], ['password', '/?modal=password', true], ['profile', '/?modal=profile', true], ['worker', '/?modal=worker', true], ['organization', '/?modal=organization', true]];
const collect = () => {
  const px = (v) => Math.round(parseFloat(v) || 0);
  const mar = (cs) => `${px(cs.marginTop)} ${px(cs.marginRight)} ${px(cs.marginBottom)} ${px(cs.marginLeft)}`;
  const rows = [];
  for (const el of document.querySelectorAll('input:not([type=hidden]):not([type=file]), select, textarea, button')) {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden') continue;
    if (el.closest('.phone-field, .PhoneInput, .demo-credentials, .table-pagination, .pagination-page, .pagination-arrow, .accessory-suggestion-list, .size-options, .icon-button, .topbar, .sidebar, .mobile-tabbar')) continue;
    const field = el.closest('.field');
    rows.push({ kind: el.tagName.toLowerCase(), own: mar(cs), fieldMargin: field ? mar(getComputedStyle(field)) : '-', label: (el.getAttribute('aria-label') || el.textContent || el.name || '').trim().replace(/\s+/g, ' ').slice(0, 20) });
  }
  return rows;
};
const summary = {};
for (const [name, url, auth] of ROUTES) for (const w of [360, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: auth ? state : undefined });
  const page = await ctx.newPage();
  await page.goto(BASE + url, { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(1500);
  for (const r of await page.evaluate(collect)) {
    const key = `${r.kind} own[${r.own}] field[${r.fieldMargin}]`;
    summary[key] ??= { n: 0, where: new Set() };
    summary[key].n++; summary[key].where.add(`${w}/${name} ${r.label}`);
  }
  await ctx.close();
}
for (const [k, v] of Object.entries(summary).sort((a, b) => b[1].n - a[1].n)) console.log(`${v.n}\t${k}\t${[...v.where].slice(0, 2).join(' | ')}`);
await browser.close();
