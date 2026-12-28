// Barcha ko‘rinadigan input/select/textarea va tugmalar: balandlik, ichki masofa (padding), tashqi masofa (margin) — o‘lchamlar bo‘yicha guruhlab chiqaradi.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const ROUTES = [['login', '/login', false], ['overview', '/', true], ['equipment', '/?view=equipment', true], ['settings', '/?view=settings', true], ['add', '/?modal=add', true], ['password', '/?modal=password', true], ['profile', '/?modal=profile', true], ['worker', '/?modal=worker', true]];
const WIDTHS = (process.env.WIDTHS || '360,1440').split(',').map(Number);
const SCHEMES = (process.env.SCHEMES || 'light').split(',');
const collect = () => {
  const rows = [];
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const px = (v) => parseFloat(v) || 0;
  for (const el of document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, button')) {
    if (!vis(el)) continue;
    if (el.closest('[role="dialog"]') && !el.closest('[role="dialog"]').getBoundingClientRect().height) continue;
    const cs = getComputedStyle(el);
    const kind = el.tagName === 'BUTTON' ? 'button' : el.tagName.toLowerCase();
    const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    rows.push({
      kind, label, h: Math.round(el.getBoundingClientRect().height),
      pad: `${px(cs.paddingTop)} ${px(cs.paddingRight)} ${px(cs.paddingBottom)} ${px(cs.paddingLeft)}`,
      mar: `${px(cs.marginTop)} ${px(cs.marginRight)} ${px(cs.marginBottom)} ${px(cs.marginLeft)}`,
      inField: !!el.closest('.field, .phone-field, .login-password, .ai-field, .search-field'),
      abs: cs.position === 'absolute',
    });
  }
  return rows;
};
const out = {};
for (const scheme of SCHEMES) for (const w of WIDTHS) for (const [name, url, auth] of ROUTES) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: auth ? state : undefined, colorScheme: scheme });
  const page = await ctx.newPage();
  await page.goto(BASE + url, { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(1800);
  out[`${scheme}/${w}/${name}`] = await page.evaluate(collect);
  await ctx.close();
}
// Yig‘ma: inputlar uchun balandlik va padding bo‘yicha noyob qiymatlar.
const summary = {};
for (const [k, rows] of Object.entries(out)) for (const r of rows) {
  const key = `${r.kind} h=${r.h} pad=[${r.pad}]`;
  summary[key] ??= { count: 0, where: new Set() };
  summary[key].count++; summary[key].where.add(k.split('/').slice(1).join('/') + ' ' + r.label);
}
const lines = Object.entries(summary).sort((a, b) => b[1].count - a[1].count).map(([k, v]) => `${v.count}\t${k}\t${[...v.where].slice(0, 3).join(' | ')}`);
console.log(lines.join('\n'));
{
  const fs = await import('node:fs');
  fs.writeFileSync('/tmp/control-audit.json', JSON.stringify(out, null, 1));
}
await browser.close();
