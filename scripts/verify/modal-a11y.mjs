// Modal: nom (sarlavha), yopish tugmasi o‘lchami, Escape, Tab ichida qolish, fokus qaytishi.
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
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/?view=equipment', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2000);
  const opener = page.getByText('Mindray DP-10 ultratovush apparati', { exact: false }).filter({ visible: true }).first();
  await opener.click();
  const dialog = page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).first();
  await dialog.waitFor({ timeout: 10000 });
  const name = await dialog.evaluate((el) => {
    const id = el.getAttribute('aria-labelledby');
    return id ? document.getElementById(id)?.textContent?.trim() : null;
  });
  const closeBox = await dialog.locator('.modal-close').boundingBox();
  // Tab 25 marta: fokus dialog ichida qolishi kerak.
  let escaped = 0;
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    if (!inside) escaped++;
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  const closed = (await page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).count()) === 0;
  const focusBack = await page.evaluate(() => document.activeElement?.textContent?.includes('Mindray DP-10') ?? false);
  out[w] = { accessibleName: name, closeButtonPx: closeBox ? Math.round(closeBox.width) + 'x' + Math.round(closeBox.height) : null, focusEscapedDialog: escaped, closedByEscape: closed, focusReturned: focusBack, errors: errors.length };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
