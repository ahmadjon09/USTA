// Yon panel amallari: nav bosish, yig‘ish/yoyish, profil modali, mobil menyu (360 px).
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const w of [1440, 360]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2000);
  const r = {};
  if (w === 1440) {
    await page.locator('.sidebar-nav .nav-item', { hasText: /Qurilma|Устройства|Equipment/ }).first().click();
    await page.waitForTimeout(800);
    r.navUrl = new URL(page.url()).searchParams.get('view');
    await page.locator('.sidebar-collapse').click();
    await page.waitForTimeout(300);
    r.collapsed = await page.locator('.app-shell.sidebar-collapsed').count();
    await page.locator('.sidebar-collapse').click();
    await page.waitForTimeout(300);
    r.expanded = await page.locator('.app-shell.sidebar-collapsed').count() === 0;
    await page.locator('.sidebar-user').click();
    await page.waitForTimeout(500);
    r.profileModal = await page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).count();
  } else {
    await page.locator('.mobile-menu-button').click();
    await page.waitForTimeout(500);
    r.menuOpen = await page.locator('.sidebar.open').count();
  }
  out[w] = { ...r, errors: errors.length };
  await ctx.close();
}
console.log(JSON.stringify(out)); await browser.close();
