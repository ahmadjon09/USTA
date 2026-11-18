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
