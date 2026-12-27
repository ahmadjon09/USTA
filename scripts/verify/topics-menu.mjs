// Topics xabar menyusi: o‘ng tugma, Escape, uzoq bosish (touch) va oddiy bosish.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: state });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(BASE + '/topics/', { waitUntil: 'load', timeout: 90000 });
await page.waitForSelector('.message-card', { timeout: 60000 }).catch(() => {});
const result = {};
const cards = await page.locator('.message-card').count();
result.cards = cards;
if (cards > 0) {
  const card = page.locator('.message-card').first();
  await card.locator('.bubble-title').click({ button: 'right' });
  result.menuAfterRightClick = await page.locator('[role="menu"]').count();
  result.menuItems = await page.locator('[role="menuitem"]').allInnerTexts();
  await page.keyboard.press('Escape');
  result.menuAfterEscape = await page.locator('[role="menu"]').count();
  // Uzoq bosish (touch): pointer hodisalari bilan
  await card.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const fire = (type) => node.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', clientX: r.left + 20, clientY: r.top + 20, isPrimary: true }));
    fire('pointerdown');
  });
  await page.waitForTimeout(650);
  result.menuAfterLongPress = await page.locator('[role="menu"]').count();
  await card.evaluate((node) => node.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' })));
  await page.keyboard.press('Escape');
  // Oddiy bosish: menyu ochilmaydi, qurilma paneli ochiladi
  await card.locator('.bubble-action').click();
  await page.waitForTimeout(400);
  result.url = page.url(); result.deviceOpenedOnTap = page.url().includes('device='); result.menuLeft = await page.locator('[role="menu"]').count();
}
result.pageErrors = errors.length;
await page.screenshot({ path: 'docs/screenshots/topics-menu-1440.png' });
await browser.close();
console.log(JSON.stringify(result, null, 2));
