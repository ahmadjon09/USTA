import { test, expect } from '@playwright/test';
import type { Equipment } from '../../lib/types';
import { readFile, writeFile } from 'node:fs/promises';
import { chooseOption, chooseOptionByLabel, openOptionCount } from './select-helpers';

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
  expect(await openOptionCount(district)).toBe(16); // 14 areas, the prompt, and Other
  await expect(district).toHaveAttribute('data-value', '');
  await expect(institution).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const apiRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
  });
  await context.setOffline(true);
  try {
    await chooseOption(district, 'chortoq-tumani');
    await institution.click();
    await expect(options).toHaveCount(21);
    await institution.fill('ОП №51');
    await expect(options).toHaveCount(1);
    await expect(options.first()).toContainText('Chortoq tumani 51-sonli oilaviy poliklinikasi');
    await institution.press('ArrowDown');
    await institution.press('Enter');
    await expect(institution).toHaveValue('Chortoq tumani 51-sonli oilaviy poliklinikasi');

    await chooseOption(district, 'chust-tumani');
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
  await chooseOption(district, 'norin-tumani');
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
  await expect(district).toHaveAttribute('data-value', 'norin-tumani');
  await expect(institution).toHaveValue(name);
  await dialog.getByRole('button', { name: 'Yopish', exact: true }).click();
  await page.getByRole('button', { name: 'Qurilma qo‘shish', exact: true }).first().click();
  await chooseOption(district, 'norin-tumani');
  await institution.fill('Техника бўлими');
  await expect(dialog.getByRole('option', { name: new RegExp(name) })).toBeVisible();
  await chooseOption(district, 'chortoq-tumani');
  await institution.fill('Техника бўлими');
  await expect(dialog.getByRole('option', { name: new RegExp(name) })).toHaveCount(0);

  await page.reload();
  await chooseOption(district, 'norin-tumani');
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
  await chooseOption(statisticsDistrict, 'norin-tumani');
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
  await expect(dialog.getByRole('combobox', { name: 'Tashkilot nomi' })).toHaveValue(name);
  await expect(district).toHaveAttribute('data-value', 'norin-tumani');
  expect(await openOptionCount(district)).toBe(15); // 14 areas plus unassigned
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await chooseOption(district, 'chust-tumani');
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toContainText('Chust tumani · 2 qurilma');

  // The directory snapshot moves its saved suggestion immediately, without reload.
  await page.getByTestId('mobile-tabbar').getByRole('button', { name: 'Qurilma qo‘shish' }).click();
  const intake = page.getByRole('dialog', { name: addTitle });
  const intakeDistrict = intake.getByRole('combobox', { name: districtLabel });
  const institution = intake.getByRole('combobox', { name: institutionLabel, exact: true });
  await chooseOption(intakeDistrict, 'chust-tumani');
  await institution.fill(name);
  await expect(intake.getByRole('option', { name: new RegExp(name) })).toBeVisible();
  await chooseOption(intakeDistrict, 'norin-tumani');
  await institution.fill(name);
  await expect(intake.getByRole('option', { name: new RegExp(name) })).toHaveCount(0);
  await intake.getByRole('button', { name: 'Yopish', exact: true }).click();

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .getByRole('navigation', { name: 'BOSHQARUV' })
    .getByRole('button', { name: 'Statistika' })
    .click();
  await chooseOption(statisticsDistrict, 'chust-tumani');
  for (const deviceName of deviceNames)
    await expect(statsTable.getByText(deviceName, { exact: true })).toBeVisible();
  const norinRefresh = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === '/api/admin/statistics' &&
      url.searchParams.get('district') === 'norin-tumani'
    );
  });
  await chooseOption(statisticsDistrict, 'norin-tumani');
  expect((await norinRefresh).ok()).toBe(true);
  await expect(statsTable.getByText(deviceNames[0], { exact: true })).toHaveCount(0);

  await orgNav.click();
  await edit.click();
  await expect(district).toHaveAttribute('data-value', 'chust-tumani');
  await chooseOptionByLabel(district, 'Boshqa hudud / tumansiz');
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

test('browses and searches the district directory in the organization edit, then saves a selection', async ({
  page,
  context,
  request,
}) => {
  const original = 'QA uskunalar bo‘limi';
  const available = 'Chust tumani 44 - oilaviy poliklinikasi';
  const occupied = 'Chust tumani 43 - oilaviy poliklinikasi';
  const origin = { Origin: 'http://localhost:3000' };
  const device = { name: 'QA portativ UTT', phone: '+998901110023' };
  // This saved organization takes precedence over its matching directory entry.
  const existing = await request.post('/api/equipment', {
    headers: origin,
    data: { ...device, organizationName: occupied, organizationDistrictId: 'chust-tumani' },
  });
  expect(existing.status(), await existing.text()).toBe(201);
  const intake = await request.post('/api/equipment', {
    headers: origin,
    data: { ...device, organizationName: original, organizationDistrictId: 'chortoq-tumani' },
  });
  expect(intake.status(), await intake.text()).toBe(201);
  const record: Equipment = await intake.json();
  expect(record.organizationId).toBeTruthy();

  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/?view=organizations');
  await page
    .getByRole('button', { name: `Tashkilotni tahrirlash: ${original}`, exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Tashkilotni tahrirlash' });
  const name = dialog.getByRole('combobox', { name: 'Tashkilot nomi', exact: true });
  const district = dialog.getByRole('combobox', { name: districtLabel });
  const list = dialog.getByRole('listbox', { name: 'Muassasani tanlang' });
  const options = list.getByRole('option');
  await expect(name).toHaveValue(original);
  await expect(district).toHaveAttribute('data-value', 'chortoq-tumani');

  const lookups: string[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname.startsWith('/api/')) lookups.push(req.url());
  });
  await context.setOffline(true);
  try {
    // The prefilled name must not filter out all the other choices on focus.
    await name.click();
    await expect(options.filter({ hasText: 'Chortoq tumani 51-sonli' })).toBeInViewport();
    await expect(options.filter({ hasText: 'Chust tumani' })).toHaveCount(0);
    await name.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(dialog).toBeVisible();

    await chooseOption(district, 'chust-tumani');
    await expect(name).toHaveValue(original);
    await name.click();
    await expect(options.filter({ hasText: available })).toBeInViewport();
    await expect(options.filter({ hasText: 'Chortoq tumani' })).toHaveCount(0);
    await expect(options.filter({ hasText: occupied })).toHaveCount(0);
    await name.fill('ОП №44');
    await expect(options).toHaveCount(1);
    await expect(options.first()).toContainText(available);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await name.press('ArrowDown');
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    await options.first().click();
    await expect(name).toHaveValue(available);
    await expect(list).toHaveCount(0);
    expect(lookups).toEqual([]);
  } finally {
    await context.setOffline(false);
  }

  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/organizations/' + record.organizationId &&
      response.request().method() === 'PATCH',
  );
  await dialog.getByRole('button', { name: 'Saqlash', exact: true }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({
    ok: true,
    organization: { id: record.organizationId, name: available, districtId: 'chust-tumani' },
  });
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: available, exact: true })).toBeVisible();
  const linked = await request.get('/api/equipment/' + record.id);
  expect(await linked.json()).toMatchObject({
    organizationId: record.organizationId,
    organizationName: available,
    organizationDistrictId: 'chust-tumani',
  });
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
  await chooseOption(district, 'norin-tumani');
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'Bu nomdagi tashkilot tanlangan hududda mavjud.',
  );
  await expect(district).toHaveAttribute('data-value', 'norin-tumani');
  await expect(card).toContainText('Chust tumani');

  const customName = 'QA mustaqil texnika markazi';
  await dialog.getByRole('combobox', { name: 'Tashkilot nomi', exact: true }).fill(customName);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('listbox')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Saqlash' }).click();
  await expect(dialog).toHaveCount(0);
  const renamed = page.locator('.org-card').filter({ hasText: customName });
  await expect(renamed).toContainText('Norin tumani · 1 qurilma');
});
