import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from '@zxing/library';
import type { Equipment } from '../../lib/types';
import { chooseOption } from './select-helpers';

const origin = { Origin: 'http://localhost:3000' };
let backup: string;

test.beforeAll(async ({ request }) => {
  await request.get('/');
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});

async function createDevice(
  request: APIRequestContext,
  name: string,
  organizationDistrictId?: string,
): Promise<Equipment> {
  const response = await request.post('/api/equipment', {
    headers: origin,
    data: {
      name,
      serialNumber: 'QA-' + Math.random().toString(36).slice(2, 8).toUpperCase(),
      ownerName: 'QA Export Owner',
      phone: '+998901112233',
      organizationName: organizationDistrictId ? 'QA Excel muassasa' : '',
      organizationDistrictId,
      issue: '',
      photoId: null,
    },
  });
  expect(response.status()).toBe(201);
  return response.json();
}

async function decodeWorkbookQr(page: Page, bytes: Buffer) {
  const { width, height, luminance } = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const canvas = document.createElement('canvas');
    const width = (canvas.width = image.naturalWidth);
    const height = (canvas.height = image.naturalHeight);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    // The QR is black on white: one color channel is enough.
    return { width, height, luminance: Array.from(rgba.filter((_, i) => i % 4 === 0)) };
  }, bytes.toString('base64'));
  const raster = new RGBLuminanceSource(Uint8ClampedArray.from(luminance), width, height);
  return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(raster))).getText();
}

test('filtered Excel export includes districts and scannable QR images without extra API calls', async ({
  page,
  request,
}, testInfo) => {
  const ready = await createDevice(request, 'QA export ready', 'chortoq-tumani');
  const unassigned = await createDevice(request, 'QA export ready without district');
  for (const device of [ready, unassigned]) {
    const response = await request.patch('/api/equipment/' + device.id, {
      headers: origin,
      data: { version: device.version, status: 'ready' },
    });
    expect(response.ok()).toBe(true);
  }
  await createDevice(request, 'QA export repairing');

  await page.goto('/?modal=export', { waitUntil: 'networkidle' });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: /^Tayyor/ }).click();
  await dialog.getByRole('radio', { name: 'Barcha vaqt', exact: true }).click();
  await expect(dialog.getByRole('checkbox', { name: 'QR kodlarni qo‘shish' })).toBeChecked();

  const requests: string[] = [];
  page.on('request', (req) => requests.push(req.url()));
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Excel faylni yuklash' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/^ustaxona-\d{4}-\d{2}-\d{2}-ready-history\.xlsx$/);

  const output = testInfo.outputPath('filtered.xlsx');
  await download.saveAs(output);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(output);
  const sheet = workbook.worksheets[0];
  const header = sheet.getRow(1);
  expect(header.getCell(18).value).toBe('Mijoz sahifasi');
  expect(header.getCell(19).value).toBe('Aksessuarlar');
  expect(header.getCell(20).value).toBe('Tuman yoki shahar');
  expect(header.getCell(21).value).toBe('QR kod');
  const rows = new Map<string, ExcelJS.Row>();
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    expect(row.getCell(8).value).toBe('Tayyor');
    rows.set(row.getCell(3).text, row);
  });
  expect(rows.has('QA export repairing')).toBe(false);
  const assignedRow = rows.get(ready.name)!;
  expect(assignedRow.getCell(20).value).toBe('Chortoq tumani');
  expect(rows.get(unassigned.name)!.getCell(20).value).toBe('Tuman ko‘rsatilmagan');
  const url = `${origin.Origin}/q/${ready.publicToken}`;
  expect(assignedRow.getCell(18).value).toEqual({ text: url, hyperlink: url });
  const images = sheet.getImages();
  expect(images).toHaveLength(sheet.rowCount - 1);
  expect(images.every((image) => image.range.tl.nativeCol === 20)).toBe(true);
  const anchor = images.find((image) => image.range.tl.nativeRow === assignedRow.number - 1)!;
  const image = workbook.getImage(Number(anchor.imageId));
  expect(image.extension).toBe('png');
  expect(await decodeWorkbookQr(page, Buffer.from(image.buffer!))).toBe(url);
  expect(requests.filter((url) => new URL(url).pathname.startsWith('/api/'))).toEqual([
    `${origin.Origin}/api/export?status=ready&range=all`,
  ]);
  expect(requests.every((url) => new URL(url).origin === origin.Origin)).toBe(true);
});

test('Excel keeps clickable links if local QR generation fails', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const toDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (type, quality) {
      if (type === 'image/png') throw new Error('Canvas export is unavailable');
      return toDataURL.call(this, type, quality);
    };
  });
  await page.goto('/?modal=export');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Barcha vaqt', exact: true }).click();
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Excel faylni yuklash' }).click();
  const output = testInfo.outputPath('without-qr-fallback.xlsx');
  await (await pending).saveAs(output);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(output);
  const sheet = workbook.worksheets[0];
  expect(sheet.getImages()).toHaveLength(0);
  expect(sheet.getRow(2).getCell(18).hyperlink).toMatch(/\/q\/[A-Za-z0-9_-]{32}$/);
  await expect(
    page.getByText('Ayrim QR kodlarni yaratib bo‘lmadi.', { exact: false }),
  ).toBeVisible();
});

test('export dialog validates a custom date range', async ({ page }) => {
  await page.goto('/?modal=export');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Tanlangan muddat', exact: true }).click();
  const from = dialog.getByLabel('Boshlanish sanasi');
  await expect(from).toBeVisible();
  await expect(dialog.getByLabel('Tugash sanasi')).toBeVisible();
  await from.fill('2026-01-10');
  await dialog.getByLabel('Tugash sanasi').fill('2026-01-05');
  await expect(dialog.getByRole('alert')).toContainText('Tugash sanasi');
  await expect(dialog.getByRole('button', { name: 'Excel faylni yuklash' })).toBeDisabled();
});

test('new device form suggests accessories per device name and stores custom ones', async ({
  page,
  request,
}) => {
  await page.goto('/?modal=add');
  const dialog = page.getByRole('dialog');
  // A Cyrillic device name still resolves to the Latin accessory catalogue.
  await dialog.getByPlaceholder('Masalan, Mindray DP-10 UTT apparati').fill('ЭКГ аппарати');
  const suggestions = dialog.locator('.accessory-suggestions');
  await expect(suggestions).toContainText('220V kabel');
  await expect(suggestions).toContainText('EKG kabeli');
  await dialog.getByRole('button', { name: 'EKG kabeli', exact: true }).click();
  await expect(dialog.locator('.accessory-chip')).toContainText('EKG kabeli');

  // Custom accessory, not part of the suggestion catalogue.
  const custom = dialog.getByPlaceholder('Aksessuar nomi (masalan, 220V kabel)');
  await custom.fill('Qo‘shimcha adapter');
  await custom.press('Enter');
  await expect(
    dialog.locator('.accessory-chip').filter({ hasText: 'Qo‘shimcha adapter' }),
  ).toHaveCount(1);

  await dialog.getByPlaceholder('Qurilmaning seriya raqami').fill('QA-EKG-1');
  await dialog.getByPlaceholder('Ism va familiya').fill('QA Accessory Owner');
  await dialog.getByPlaceholder('+998 90 123 45 67').fill('+998901112244');
  await dialog.getByRole('button', { name: 'Qabul qilish', exact: true }).click();
  await expect(page).toHaveURL(/modal=equipment/);
  const id = new URL(page.url()).searchParams.get('id');
  const device = await (await request.get('/api/equipment/' + id)).json();
  expect(device.accessories).toEqual(['EKG kabeli', 'Qo‘shimcha adapter']);
  await expect(dialog.locator('.detail-accessories')).toContainText('Qo‘shimcha adapter');
});

test('organization autocomplete filters the in-memory cache without new requests', async ({
  page,
}) => {
  await page.goto('/?modal=add');
  const dialog = page.getByRole('dialog');
  const input = dialog.getByPlaceholder('Tashkilotni qidiring yoki yangi nom kiriting');
  let organizationRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/organizations')) organizationRequests++;
  });
  await chooseOption(dialog.getByRole('combobox', { name: 'Tuman yoki shahar' }), '_other');
  await input.click();
  // Cyrillic input finds a Latin organization name.
  await input.pressSequentially('диагностика', { delay: 40 });
  await expect(dialog.getByRole('option', { name: /Viloyat diagnostika markazi/ })).toBeVisible();
  await expect(dialog.locator('.autocomplete-local')).toContainText('qidiruv lokal');
  // Typing never reached the server: the list was cached on first load.
  expect(organizationRequests).toBe(0);
});

test('refresh button updates data in place without a browser reload', async ({ page }) => {
  await page.goto('/?view=equipment');
  await expect(page.locator('.equipment-table, .mobile-equipment-list').first()).toBeVisible();
  let bootstrapRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/bootstrap')) bootstrapRequests++;
  });
  await page.evaluate(() => {
    (window as unknown as { __noReload: boolean }).__noReload = true;
  });
  await page.getByTestId('refresh-button').click();
  await expect(page.locator('.toast').last()).toContainText('Ma’lumotlar yangilandi');
  expect(bootstrapRequests).toBeGreaterThan(0);
  // The same document is still on screen: no browser reload happened.
  expect(
    await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload),
  ).toBe(true);
});
