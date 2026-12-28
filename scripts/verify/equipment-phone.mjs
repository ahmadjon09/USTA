// Qurilma formasi telefon maydoni: noto‘g‘ri raqam bilan yuborish, xato matni inputga bog‘lanishi (aria-invalid, aria-describedby).
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const w of [1440, 360]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, storageState: state });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/?modal=add', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2500);
  const dialog = page.locator('[role="dialog"]').filter({ hasNotText: 'Next.js' }).first();
  const phoneInput = dialog.locator('.phone-field input').first();
  const hasPhone = await phoneInput.count();
  if (hasPhone) {
    await phoneInput.click();
    await phoneInput.fill('+998 9');
    await phoneInput.blur();
  }
  // Yerli `required` tekshiruvi bo‘sh name maydonida avval to‘xtatadi; telefon JS tekshiruvini sinash uchun noValidate.
  await dialog.locator('form').first().evaluate((f) => { f.noValidate = true; }).catch(() => {});
  const submit = dialog.locator('button[type="submit"]').first();
  if (await submit.count()) await submit.click().catch(() => {});
  await page.waitForTimeout(800);
  const res = await dialog.evaluate((el) => {
    const input = el.querySelector('.phone-field input');
    const describedBy = input?.getAttribute('aria-describedby') || '';
    const target = describedBy ? document.getElementById(describedBy.split(' ').pop()) : null;
    return {
      phoneInput: !!input,
      ariaInvalid: input?.getAttribute('aria-invalid') ?? null,
      describedByText: target?.textContent ?? null,
      fieldErrorCount: el.querySelectorAll('.phone-field ~ *, .field-error').length,
    };
  }).catch((e) => ({ err: e.message.slice(0, 120) }));
  out[w] = { hasPhone, ...res, pageErrors: errors.length };
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
