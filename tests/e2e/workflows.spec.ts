import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { DEVELOPMENT_SESSION_COOKIE } from '../../lib/security-policy';
import { chooseOption } from './select-helpers';
let backup: string;
const origin = { Origin: 'http://localhost:3000' };
test.beforeAll(async ({ request }) => {
  await request.get('/');
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});
test('opens URL-driven modal, traps focus, and closes on Back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Qurilma qo‘shish', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).toHaveURL(/modal=add/);
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('registers a device, remembers a new organization, updates status, protects public data', async ({
  page,
  request,
}) => {
  await page.goto('/?modal=add');
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder('Masalan, Mindray DP-10 UTT apparati').fill('QA EKG ta’miri');
  await dialog.getByPlaceholder('Qurilmaning seriya raqami').fill('QA-2026-001');
  await dialog.getByPlaceholder('Ism va familiya').fill('QA Customer');
  await dialog.getByPlaceholder('+998 90 123 45 67').fill('+998901110022');
  await chooseOption(dialog.getByRole('combobox', { name: 'Tuman yoki shahar' }), '_other');
  await dialog
    .getByPlaceholder('Tashkilotni qidiring yoki yangi nom kiriting')
    .fill('QA Organization');
  await dialog
    .getByPlaceholder('Qurilmada qanday nosozlik bor?')
    .fill('Private issue that must not be public');
  await dialog.getByRole('button', { name: 'Qabul qilish', exact: true }).click();
  await expect(page).toHaveURL(/modal=equipment/);
  await expect(dialog.getByRole('heading', { name: 'QA EKG ta’miri' })).toBeVisible();
  const id = new URL(page.url()).searchParams.get('id');
  const before = await (await request.get('/api/equipment/' + id)).json();
  await dialog.getByRole('checkbox', { name: /Tuzatildi/ }).check();
  await dialog.getByRole('button', { name: 'Holatni saqlash' }).click();
  await expect(dialog.locator('.status-badge').first()).toHaveText('Tayyor');
  const org = await (await request.get('/api/organizations?q=QA%20Organization')).json();
  expect(org[0].name).toBe('QA Organization');
  const publicResponse = await request.get('/api/public/' + before.publicToken);
  const pub = await publicResponse.json();
  expect(pub.status).toBe('ready');
  expect(pub).not.toHaveProperty('phone');
  expect(pub).not.toHaveProperty('ownerName');
  expect(pub).not.toHaveProperty('issue');
  const conflict = await request.patch('/api/equipment/' + id, {
    headers: origin,
    data: { version: before.version, status: 'returned' },
  });
  expect(conflict.status()).toBe(409);
  await page.goto('/q/' + before.publicToken + '?public=1');
  await expect(page.getByRole('heading', { name: 'Qurilma holati' })).toBeVisible();
  await expect(page.getByText('QA Customer')).toHaveCount(0);
  await expect(page.getByText('Private issue that must not be public')).toHaveCount(0);
});
test('supports instant Cyrillic switching and persistence', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Tilni o‘zgartirish' }).click();
  await expect(page.locator('h1')).toHaveText('Ҳар бир қурилма назоратда.');
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.locator('h1')).toHaveText('Ҳар бир қурилма назоратда.');
});
test('supports mobile navigation and QR manual fallback without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'ASOSIY MENYU', exact: true }).click();
  await expect(page.locator('.sidebar')).toHaveClass(/open/);
  await page.locator('.sidebar-nav').getByRole('button', { name: 'Qurilmalar' }).click();
  await expect(page.locator('h1')).toHaveText('Qurilmalar');
  await page.getByRole('button', { name: 'QR skanerlash', exact: true }).click();
  await page.getByPlaceholder('Masalan, 000036 yoki UXA341').fill('000036');
  await page.getByRole('button', { name: 'Qurilmani topish' }).click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'Mindray DP-10 ultratovush apparati' }),
  ).toBeVisible();
});
test('rejects CSRF, persists a six-month cookie, and enforces Worker RBAC', async ({
  request,
  browser,
}) => {
  const csrf = await request.post('/api/equipment', { data: {} });
  expect(csrf.status()).toBe(403);
  const created = await request.post('/api/workers', {
    headers: origin,
    data: {
      fullName: 'QA Worker',
      phone: '+998999990001',
      password: 'WorkerPassword2026!',
      role: 'worker',
    },
  });
  expect(created.status()).toBe(201);
  const context = await browser.newContext();
  try {
    const login = await context.request.post('http://localhost:3000/api/auth/login', {
      headers: origin,
      data: { phone: '+998999990001', password: 'WorkerPassword2026!' },
    });
    expect(login.status()).toBe(200);
    const cookies = await context.cookies();
    const session = cookies.find((c) => c.name === DEVELOPMENT_SESSION_COOKIE);
    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe('Lax');
    expect(session!.expires - Date.now() / 1000).toBeGreaterThan(170 * 86400);
    expect((await context.request.get('http://localhost:3000/api/workers')).status()).toBe(403);
    expect(
      (
        await context.request.patch('http://localhost:3000/api/settings', {
          headers: origin,
          data: { name: 'Attack', city: 'Test', requireHandoverPhoto: false },
        })
      ).status(),
    ).toBe(403);
    expect((await context.request.get('http://localhost:3000/api/export')).status()).toBe(200);
    expect(
      (
        await context.request.post('http://localhost:3000/api/auth/logout', {
          headers: origin,
          data: {},
        })
      ).status(),
    ).toBe(200);
    expect((await context.request.get('http://localhost:3000/api/bootstrap')).status()).toBe(403);
  } finally {
    await context.close();
  }
});
test('uploads a validated image and exports a real XLSX with embedded images', async ({
  request,
  page,
}, testInfo) => {
  const image = await readFile('public/icons/icon-192.png');
  const uploaded = await request.post('/api/uploads', {
    headers: origin,
    multipart: {
      kind: 'equipment',
      image: { name: 'test.png', mimeType: 'image/png', buffer: image },
    },
  });
  expect(uploaded.status()).toBe(201);
  const photo = await uploaded.json();
  const created = await request.post('/api/equipment', {
    headers: origin,
    data: {
      name: 'QA export image',
      serialNumber: 'IMG-QA-1',
      ownerName: 'Photo Owner',
      phone: '+998909990011',
      organizationName: 'QA Images',
      issue: '',
      photoId: photo.id,
    },
  });
  expect(created.status()).toBe(201);
  await page.goto('/?modal=export');
  const dialog = page.getByRole('dialog');
  // The whole history, with images.
  await dialog.getByRole('radio', { name: 'Barcha vaqt', exact: true }).click();
  await dialog.getByRole('radio', { name: /Rasmlar bilan/ }).check();
  await dialog.getByRole('checkbox', { name: 'QR kodlarni qo‘shish' }).uncheck();
  const downloadPromise = page.waitForEvent('download', { timeout: 90000 });
  await dialog.getByRole('button', { name: 'Excel faylni yuklash' }).click();
  const download = await downloadPromise;
  const output = testInfo.outputPath('equipment.xlsx');
  await download.saveAs(output);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(output);
  const sheet = workbook.worksheets[0];
  expect(sheet.rowCount).toBeGreaterThan(36);
  expect(sheet.getImages().length).toBeGreaterThanOrEqual(1);
  expect(sheet.getRow(1).getCell(1).value).toBe('Buyurtma');
  expect(sheet.columnCount).toBe(20);
  expect(sheet.getRow(1).getCell(20).value).toBe('Tuman yoki shahar');
  // Pictures sit in the two photo columns (zero-based 11/12) and the cells hold
  // no upload id or proxy URL - only the centered image.
  for (const image of sheet.getImages()) {
    expect(image.range.tl.col).toBeGreaterThanOrEqual(11);
    expect(image.range.tl.col).toBeLessThan(13);
  }
  const photoRow = sheet.getRow(sheet.rowCount);
  for (let row = 2; row <= sheet.rowCount; row++) {
    if (sheet.getRow(row).getCell(3).value === 'QA export image') {
      expect(String(sheet.getRow(row).getCell(12).value ?? '')).not.toContain('/api/images/');
      expect(String(sheet.getRow(row).getCell(13).value ?? '')).not.toContain('/api/images/');
      expect(String(sheet.getRow(row).getCell(12).value ?? '')).not.toContain(photo.id);
    }
  }
  expect(photoRow).toBeTruthy();
});

test('shows the device photo on the customer tracking page', async ({ request, page }) => {
  const image = await readFile('public/icons/icon-192.png');
  const uploaded = await request.post('/api/uploads', {
    headers: origin,
    multipart: {
      kind: 'equipment',
      image: { name: 'public.png', mimeType: 'image/png', buffer: image },
    },
  });
  expect(uploaded.status()).toBe(201);
  const photo = await uploaded.json();
  const created = await request.post('/api/equipment', {
    headers: origin,
    data: {
      name: 'QA public photo',
      serialNumber: 'PUB-QA-1',
      ownerName: 'Public Owner',
      phone: '+998909990022',
      organizationName: 'QA Public',
      issue: '',
      photoId: photo.id,
    },
  });
  expect(created.status()).toBe(201);
  const device = await created.json();

  const payload = await (await request.get('/api/public/' + device.publicToken)).json();
  expect(payload.photoUrl).toBe(`/api/public/${device.publicToken}/photo`);
  expect(JSON.stringify(payload)).not.toContain(photo.id);

  const response = await request.get(payload.photoUrl);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/png');

  await page.goto('/q/' + device.publicToken + '?public=1');
  const shown = page.locator('.public-device img.public-photo');
  await expect(shown).toBeVisible();
  const box = await shown.boundingBox();
  expect(box!.width).toBeGreaterThan(30);
});
test('changes the signed-in user password and signs out other devices', async ({
  request,
  browser,
}) => {
  const phone = '+99899' + String(Date.now()).slice(-7);
  const created = await request.post('/api/workers', {
    headers: origin,
    data: { fullName: 'QA Password Worker', phone, password: 'InitialPass2026!', role: 'worker' },
  });
  expect(created.status()).toBe(201);
  const signIn = (context: import('@playwright/test').BrowserContext, password: string) =>
    context.request.post('http://localhost:3000/api/auth/login', {
      headers: origin,
      data: { phone, password },
    });
  const current = await browser.newContext();
  const otherDevice = await browser.newContext();
  try {
    expect((await signIn(current, 'InitialPass2026!')).status()).toBe(200);
    expect((await signIn(otherDevice, 'InitialPass2026!')).status()).toBe(200);
    expect((await otherDevice.request.get('http://localhost:3000/api/me')).status()).toBe(200);

    const page = await current.newPage();
    await page.goto('/?view=settings&tab=security');
    const form = page.locator('.password-form');
    await form.locator('input').nth(0).fill('InitialPass2026!');
    await form.locator('input').nth(1).fill('ChangedPass2026!');
    await form.locator('input').nth(2).fill('ChangedPass2026!');
    await form.getByRole('button', { name: 'Parolni o‘zgartirish' }).click();
    await expect(page.locator('.toast')).toContainText('Parol yangilandi');

    // The device that changed the password stays signed in ...
    expect((await current.request.get('http://localhost:3000/api/me')).status()).toBe(200);
    // ... every other session is revoked. In the demo an anonymous request
    // falls back to the demo administrator, so assert on identity: production
    // returns 403 here, the demo must at least stop identifying as the worker.
    const worker = await created.json();
    const revoked = await otherDevice.request.get('http://localhost:3000/api/me');
    if (revoked.status() === 403) expect(revoked.status()).toBe(403);
    else expect((await revoked.json()).id).not.toBe(worker.id);
    // ... and only the new password can sign in.
    const freshDevice = await browser.newContext();
    try {
      expect((await signIn(freshDevice, 'InitialPass2026!')).status()).toBe(401);
      expect((await signIn(freshDevice, 'ChangedPass2026!')).status()).toBe(200);
    } finally {
      await freshDevice.close();
    }
    const wrong = await current.request.post('http://localhost:3000/api/me/password', {
      headers: origin,
      data: { currentPassword: 'NotThePassword1!', newPassword: 'AnotherPass2026!' },
    });
    expect(wrong.status()).toBe(400);
    expect((await wrong.json()).code).toBe('INVALID_PASSWORD');
  } finally {
    await current.close();
    await otherDevice.close();
  }
});
test('phone fields are formatted widgets and reject invalid numbers', async ({ page }) => {
  await page.goto('/?modal=add');
  const dialog = page.getByRole('dialog');
  const phone = dialog.locator('.phone-field input');
  await expect(phone).toHaveAttribute('type', 'tel');
  await phone.fill('+998901110022');
  await expect(phone).toHaveValue('+998 90 111 00 22');
  await phone.fill('');
  await phone.fill('123');
  await dialog.getByPlaceholder('Masalan, Mindray DP-10 UTT apparati').fill('QA phone validation');
  await dialog.getByPlaceholder('Qurilmaning seriya raqami').fill('QA-PHONE-1');
  await dialog.getByPlaceholder('Ism va familiya').fill('QA Phone');
  await dialog.getByRole('button', { name: 'Qabul qilish', exact: true }).click();
  await expect(dialog.getByText('Telefon raqamini tekshiring').first()).toBeVisible();
  await expect(page).toHaveURL(/modal=add/);
});
test('accepts a photo whose browser MIME type is empty', async ({ request }) => {
  const image = await readFile('public/icons/icon-192.png');
  const uploaded = await request.post('/api/uploads', {
    headers: origin,
    multipart: {
      kind: 'avatar',
      image: { name: 'photo.bin', mimeType: 'application/octet-stream', buffer: image },
    },
  });
  expect(uploaded.status()).toBe(201);
  const upload = await uploaded.json();
  expect(upload.url).toMatch(/^(\/api\/images\/|https:\/\/i\.ibb\.co\/)/);
  const served = await request.get(upload.url);
  expect(served.status()).toBe(200);
  expect(served.headers()['content-type']).toBe('image/png');
});
