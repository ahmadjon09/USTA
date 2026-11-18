import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';

const origin = { Origin: 'http://localhost:3000' };
let backup: string;

test.beforeAll(async ({ request }) => {
  await request.get('/');
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});

async function createDevice(request: import('@playwright/test').APIRequestContext, name: string) {
  const response = await request.post('/api/equipment', {
    headers: origin,
    data: {
      name,
      serialNumber: 'QA-' + Math.random().toString(36).slice(2, 8).toUpperCase(),
      ownerName: 'QA Export Owner',
      phone: '+998901112233',
      organizationName: '',
      issue: '',
      photoId: null,
    },
  });
  expect(response.status()).toBe(201);
  return response.json();
}

test('export dialog filters the workbook by status and period', async ({
  page,
  request,
}, testInfo) => {
  const ready = await createDevice(request, 'QA export ready');
  await request.patch('/api/equipment/' + ready.id, {
    headers: origin,
    data: { version: ready.version, status: 'ready' },
  });
  await createDevice(request, 'QA export repairing');

  await page.goto('/?modal=export');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // Status + period chips are real radio buttons.
  await dialog.getByRole('radio', { name: /^Tayyor/ }).click();
  await dialog.getByRole('radio', { name: 'Barcha vaqt', exact: true }).click();

  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Excel faylni yuklash' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/^ustaxona-\d{4}-\d{2}-\d{2}-ready-history\.xlsx$/);

  const output = testInfo.outputPath('filtered.xlsx');
  await download.saveAs(output);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(output);
  const sheet = workbook.worksheets[0];
  // Both columns are exported; the contact link and accessory names are distinct.
  expect(sheet.getRow(1).getCell(18).value).toBe('Mijoz sahifasi');
  expect(sheet.getRow(1).values).toContain('Aksessuarlar');
  const names: string[] = [];
  for (let row = 2; row <= sheet.rowCount; row++) {
    // Status column always reads "Tayyor": no other status slipped through.
    expect(sheet.getRow(row).getCell(8).value).toBe('Tayyor');
    names.push(String(sheet.getRow(row).getCell(3).value));
  }
  expect(names).toContain('QA export ready');
  expect(names).not.toContain('QA export repairing');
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
  await dialog.getByRole('combobox', { name: 'Tuman yoki shahar' }).selectOption('_other');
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
