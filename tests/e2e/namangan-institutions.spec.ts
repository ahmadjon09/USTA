import { test, expect } from '@playwright/test';
import type { Equipment } from '../../lib/types';
import { readFile, writeFile } from 'node:fs/promises';

const districtLabel = 'Tuman yoki shahar';
const institutionLabel = 'Muassasa';
const addTitle = 'Yangi qurilma';

let backup: string;
test.beforeAll(async () => {
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});

test('selects a district first and filters only its institutions while offline', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/?modal=add');
  const dialog = page.getByRole('dialog', { name: addTitle });
  const district = dialog.getByRole('combobox', { name: districtLabel });
  const institution = dialog.getByRole('combobox', { name: institutionLabel, exact: true });
  const options = dialog.getByRole('listbox', { name: 'Muassasani tanlang' }).getByRole('option');
  await expect(district.locator('option')).toHaveCount(16); // 14 areas, the prompt, and Other
  await expect(district).toHaveValue('');
  await expect(institution).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const apiRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
  });
  await context.setOffline(true);
  try {
    await district.selectOption('chortoq-tumani');
    await institution.click();
    await expect(options).toHaveCount(21);
    await institution.fill('ОП №51');
    await expect(options).toHaveCount(1);
    await expect(options.first()).toContainText('Chortoq tumani 51-sonli oilaviy poliklinikasi');
    await institution.press('ArrowDown');
    await institution.press('Enter');
    await expect(institution).toHaveValue('Chortoq tumani 51-sonli oilaviy poliklinikasi');

    await district.selectOption('chust-tumani');
    await expect(institution).toHaveValue('');
    await institution.click();
    await expect(options).toHaveCount(20);
    await expect(options.filter({ hasText: 'Chortoq' })).toHaveCount(0);
    await options.first().click();
    await expect(institution).toHaveValue('Chust tumani 43 - oilaviy poliklinikasi');
    expect(apiRequests).toEqual([]);
  } finally {
    await context.setOffline(false);
  }
});

test('saves a typed institution, restores it on edit, and reuses it after reload', async ({
  page,
  request,
}) => {
  const name = 'QA Namangan texnika bo‘limi';
  await page.goto('/?modal=add');
  const dialog = page.getByRole('dialog');
  const district = dialog.getByRole('combobox', { name: districtLabel });
  const institution = dialog.getByRole('combobox', { name: institutionLabel, exact: true });
  await dialog.getByRole('combobox', { name: 'Qurilma nomi' }).fill('QA diagnostika qurilmasi');
  await dialog.getByPlaceholder('+998 90 123 45 67').fill('+998901110023');
  await district.selectOption('norin-tumani');
  await institution.fill(name);
  await expect(dialog.getByText('Yangi tashkilot sifatida saqlanadi')).toBeVisible();
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/equipment' && r.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Qabul qilish', exact: true }).click();
  const created = await response;
  expect(created.status()).toBe(201);
  const record = (await created.json()) as Equipment;
  expect(record).toMatchObject({ organizationName: name, organizationDistrictId: 'norin-tumani' });
  expect(record.organizationId).toBeTruthy();
  await expect(dialog.getByText(`${name} · Norin tumani`)).toBeVisible();
  const organizations = await request.get('/api/organizations', { params: { q: name } });
  expect(await organizations.json()).toContainEqual({
    id: record.organizationId,
    name,
    districtId: 'norin-tumani',
    equipmentCount: 1,
  });

  await dialog.getByRole('button', { name: 'Tahrirlash', exact: true }).click();
  await expect(district).toHaveValue('norin-tumani');
  await expect(institution).toHaveValue(name);
  await dialog.getByRole('button', { name: 'Yopish', exact: true }).click();
  await page.getByRole('button', { name: 'Qurilma qo‘shish', exact: true }).first().click();
  await district.selectOption('norin-tumani');
  await institution.fill('Техника бўлими');
  await expect(dialog.getByRole('option', { name: new RegExp(name) })).toBeVisible();
  await district.selectOption('chortoq-tumani');
  await institution.fill('Техника бўлими');
  await expect(dialog.getByRole('option', { name: new RegExp(name) })).toHaveCount(0);

  await page.reload();
  await district.selectOption('norin-tumani');
  await institution.fill('техника бўлими');
  await dialog.getByRole('option', { name: new RegExp(name) }).click();
  await expect(institution).toHaveValue(name);

  await page.goto('/?view=organizations');
  const card = page.locator('.org-card').filter({ has: page.getByRole('heading', { name }) });
  await expect(card).toContainText('Norin tumani');
  await card.getByRole('button', { name: 'Qurilmalarni ko‘rish' }).click();
  await expect(page).toHaveURL(new RegExp(`organizationId=${record.organizationId}`));
  await expect(page.locator('.equipment-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.equipment-table tbody tr')).toContainText('QA diagnostika qurilmasi');
  await page.getByRole('button', { name: 'Tashkilot filtrini tozalash' }).click();
  await expect(page).not.toHaveURL(/organizationId=/);
});

test('moves a whole organization to a new district from its card without changing its links', async ({
  page,
  request,
}) => {
  const name = 'QA tuman servis markazi';
  const deviceNames = ['QA tuman UTT', 'QA tuman EKG'];
  const devices: Equipment[] = [];
  for (const deviceName of deviceNames) {
    const response = await request.post('/api/equipment', {
      headers: { Origin: 'http://localhost:3000' },
      data: {
        name: deviceName,
        phone: '+998901110023',
        organizationName: name,
        organizationDistrictId: 'norin-tumani',
      },
    });
    expect(response.status(), await response.text()).toBe(201);
    devices.push(await response.json());
  }
  const organizationId = devices[0].organizationId;
  expect(organizationId).toBeTruthy();
  expect(devices[1].organizationId).toBe(organizationId);

  // Populate the original statistics filter before the mutation.
  await page.goto('/?view=statistics');
  const statisticsDistrict = page.getByRole('combobox', { name: districtLabel });
  const statsTable = page.getByRole('table', { name: 'Qurilma turlari va modellari' });
  await statisticsDistrict.selectOption('norin-tumani');
  await expect(statsTable.getByText(deviceNames[0], { exact: true })).toBeVisible();
  const orgNav = page
    .getByRole('navigation', { name: 'ASOSIY MENYU', exact: true })
    .getByRole('button', { name: 'Tashkilotlar', exact: true });
  await orgNav.click();
  const card = page
    .locator('.org-card')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
  const edit = card.getByRole('button', { name: `Tashkilotni tahrirlash: ${name}`, exact: true });
  await expect(card).toContainText('Norin tumani');

  await page.setViewportSize({ width: 393, height: 852 });
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Tashkilotni tahrirlash' });
  const district = dialog.getByRole('combobox', { name: districtLabel });
  await expect(dialog.getByRole('textbox', { name: 'Tashkilot nomi' })).toHaveValue(name);
  await expect(district).toHaveValue('norin-tumani');
  await expect(district.locator('option')).toHaveCount(15); // 14 areas plus unassigned
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await district.selectOption('chust-tumani');
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toContainText('Chust tumani · 2 qurilma');

  // The directory snapshot moves its saved suggestion immediately, without reload.
  await page.getByTestId('mobile-tabbar').getByRole('button', { name: 'Qurilma qo‘shish' }).click();
  const intake = page.getByRole('dialog', { name: addTitle });
  const intakeDistrict = intake.getByRole('combobox', { name: districtLabel });
  const institution = intake.getByRole('combobox', { name: institutionLabel, exact: true });
  await intakeDistrict.selectOption('chust-tumani');
  await institution.fill(name);
  await expect(intake.getByRole('option', { name: new RegExp(name) })).toBeVisible();
  await intakeDistrict.selectOption('norin-tumani');
  await institution.fill(name);
  await expect(intake.getByRole('option', { name: new RegExp(name) })).toHaveCount(0);
  await intake.getByRole('button', { name: 'Yopish', exact: true }).click();

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .getByRole('navigation', { name: 'BOSHQARUV' })
    .getByRole('button', { name: 'Statistika' })
    .click();
  await statisticsDistrict.selectOption('chust-tumani');
  for (const deviceName of deviceNames)
    await expect(statsTable.getByText(deviceName, { exact: true })).toBeVisible();
  const norinRefresh = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === '/api/admin/statistics' &&
      url.searchParams.get('district') === 'norin-tumani'
    );
  });
  await statisticsDistrict.selectOption('norin-tumani');
  expect((await norinRefresh).ok()).toBe(true);
  await expect(statsTable.getByText(deviceNames[0], { exact: true })).toHaveCount(0);

  await orgNav.click();
  await edit.click();
  await expect(district).toHaveValue('chust-tumani');
  await district.selectOption({ label: 'Boshqa hudud / tumansiz' });
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).not.toContainText('Chust tumani');

  await card.getByRole('button', { name: 'Qurilmalarni ko‘rish' }).click();
  await expect(page).toHaveURL(new RegExp(`organizationId=${organizationId}`));
  await expect(page.locator('.equipment-table tbody tr')).toHaveCount(2);
  for (const device of devices) {
    const saved = await request.get(`/api/equipment/${device.id}`);
    expect(await saved.json()).toMatchObject({
      organizationId,
      organizationName: name,
      organizationDistrictId: null,
    });
  }
});

test('keeps the edit open if a destination district already has the organization name', async ({
  page,
  request,
}) => {
  const name = 'QA bir xil nomli markaz';
  for (const districtId of ['chust-tumani', 'norin-tumani']) {
    const response = await request.post('/api/equipment', {
      headers: { Origin: 'http://localhost:3000' },
      data: {
        name: 'QA qurilma',
        phone: '+998901110023',
        organizationName: name,
        organizationDistrictId: districtId,
      },
    });
    expect(response.status(), await response.text()).toBe(201);
  }
  await page.goto('/?view=organizations');
  const card = page
    .locator('.org-card')
    .filter({ hasText: name })
    .filter({ hasText: 'Chust tumani' });
  await card.getByRole('button', { name: `Tashkilotni tahrirlash: ${name}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Tashkilotni tahrirlash' });
  const district = dialog.getByRole('combobox', { name: districtLabel });
  await district.selectOption('norin-tumani');
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'Bu nomdagi tashkilot tanlangan hududda mavjud.',
  );
  await expect(district).toHaveValue('norin-tumani');
  await dialog.getByRole('button', { name: 'Bekor qilish' }).click();
  await expect(card).toContainText('Chust tumani');
});
