// Ketma-ket `.field` bloklari orasidagi vertikal masofa (px): har forma/ekran bo‘yicha. Gap yoki margin farqini ko‘rsatadi.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const ROUTES = [['login', '/login', false], ['add', '/?modal=add', true], ['profile', '/?modal=profile', true], ['password', '/?modal=password', true], ['worker', '/?modal=worker', true], ['organization', '/?modal=organization', true], ['settings', '/?view=settings', true], ['crm', '/crm', true]];
const collect = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const fields = [...document.querySelectorAll('.field, .ai-field')].filter(vis);
  const gaps = [];
  for (let i = 1; i < fields.length; i++) {
    const a = fields[i - 1], b = fields[i];
    if (a.parentElement !== b.parentElement) continue; // aynı konteynerdagi qo‘shni bloklar
    gaps.push(Math.round(b.getBoundingClientRect().top - a.getBoundingClientRect().bottom));
  }
  return { n: fields.length, gaps };
};
for (const [name, url, auth] of ROUTES) for (const w of [360, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: auth ? state : undefined });
  const page = await ctx.newPage();
  await page.goto(BASE + url, { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(collect);
  const uniq = [...new Set(r.gaps)].sort((a, b) => a - b);
  console.log(`${w}/${name}\tfields=${r.n}\tgaps=${JSON.stringify(uniq)}`);
  await ctx.close();
}
await browser.close();
