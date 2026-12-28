// Modal Back tekshiruvi: modal ochiladi, brauzer Back modalni yopishi kerak.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = [];
for (const w of [1440, 360]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/?view=equipment', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2500);
  const opener = page.getByText('Mindray DP-10 ultratovush apparati', { exact: false }).filter({ visible: true }).first();
  
  await opener.click({ timeout: 8000 });
  await page.waitForSelector('[role="dialog"]', { timeout: 8000 });
  const openedUrl = page.url();
  await page.goBack();
  await page.waitForTimeout(1500); const dlg = await page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).count(); const still = dlg ? await page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).first().innerText().then(t=>t.slice(0,60)).catch(()=>'') : '';
  const closed = (await page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).count()) === 0;
  const urlAfter = page.url();
  out.push({ w, openedHasModal: openedUrl.includes('modal='), backClosed: closed, stillText: still, urlHasModal: urlAfter.includes('modal='), errors: errors.length });
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
