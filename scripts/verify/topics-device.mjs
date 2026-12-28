// Topics: tuman → tashkilot → qurilma paneli (ochilish, holat formasi, yopish) va rasm ko‘ruvchi (360/1440).
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const w of (process.env.WIDTHS || '1440').split(',').map(Number)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/topics/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2500);
  const r = { steps: [] };
  const panel = page.locator('[aria-labelledby="device-title"]');
  for (let i = 0; i < 4 && !(await panel.count()); i++) {
    const actions = page.locator('.bubble-action').filter({ visible: true });
    if (await actions.count()) {
      r.steps.push('bubble');
      await actions.first().click().catch(() => {});
    } else {
      const rows = page.locator('.topic-row').filter({ visible: true });
      const n = await rows.count();
      r.steps.push(`rows:${n}`);
      if (!n) break;
      await rows.nth(Math.min(i, n - 1)).click().catch(() => {});
    }
    await page.waitForTimeout(1200);
  }
  r.panelOpen = await panel.count();
  if (r.panelOpen) {
    r.formFields = await panel.locator('select, textarea, input').count();
    r.saveButton = await panel.locator('button[type="submit"], .primary-button').count();
    r.closeButton = await panel.locator('button[aria-label]').count();
    await panel.locator('button[aria-label]').first().click().catch(() => {});
    await page.waitForTimeout(600);
    r.closedByButton = (await panel.count()) === 0;
  }
  // Qayta ochish va rasm ko‘ruvchi
  if (!(await panel.count())) {
    await page.locator('.bubble-action').first().click().catch(() => {});
    await page.waitForTimeout(900);
  }
  r.panelReopened = await panel.count();
  r.undersizedInPanel = await panel.locator('button, a[href]').evaluateAll((els) => els.filter((el) => { const q = el.getBoundingClientRect(); return q.width > 0 && (q.width < 44 || q.height < 44); }).map((el) => { const q = el.getBoundingClientRect(); return `${el.tagName}.${String(el.className).slice(0, 30)}|${el.textContent.trim().slice(0, 20)}|${Math.round(q.width)}x${Math.round(q.height)}`; })).catch(() => ['err']);
  const thumb = panel.locator('.detail-gallery button').first();
  r.thumbs = await thumb.count();
  if (r.thumbs) {
    await thumb.click().catch(() => {});
    await page.waitForTimeout(900);
      r.viewerOpen = await page.locator('.image-viewer').count();
    if (r.viewerOpen) {
      r.viewerUndersized = await page.locator('.image-viewer button').evaluateAll((els) => els.filter((el) => { const q = el.getBoundingClientRect(); return q.width > 0 && (q.width < 44 || q.height < 44); }).length);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
      r.viewerClosedByEscape = (await page.locator('.image-viewer').count()) === 0;
    }
  }
  r.errors = errors.length;
  out[w] = r;
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(out));
