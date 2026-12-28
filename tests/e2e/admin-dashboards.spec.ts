import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { STATISTICS_NAME_PAGE_SIZE } from '../../lib/admin-metrics';
import { chooseOption } from './select-helpers';

const origin = { Origin: 'http://localhost:3000' };
let backup: string;
test.beforeAll(async () => {
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});

test('statistics drills into district and unassigned names in both scripts', async ({
  page,
  request,
}) => {
  const equipment = { name: 'QA portativ UTT', phone: '+998901110845' };
  for (const data of [
    {
      ...equipment,
      organizationName: 'QA Norin muassasasi',
      organizationDistrictId: 'norin-tumani',
    },
    { ...equipment, name: 'QA tumansiz EKG' },
  ]) {
    const created = await request.post('/api/equipment', { data, headers: origin });
    expect(created.status(), await created.text()).toBe(201);
  }
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'BOSHQARUV' })
    .getByRole('button', { name: 'Statistika' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistika');
  await expect(page).toHaveURL(/\?view=statistics$/);
  await expect(page.getByRole('heading', { name: 'Hududlar bo‘yicha' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Har bir qurilma nazoratda.');
  await page.goForward();
  await page.setViewportSize({ width: 393, height: 852 });

  const district = page.getByRole('combobox', { name: 'Tuman yoki shahar' });
  const table = page.getByRole('table', { name: 'Qurilma turlari va modellari' });
  await page.getByRole('button', { name: /^Norin tumani/ }).click();
  await expect(district).toHaveAttribute('data-value', 'norin-tumani');
  await expect(table.getByRole('row', { name: 'QA portativ UTT 1' })).toBeVisible();
  await expect(table.getByText('QA tumansiz EKG')).toHaveCount(0);
  await chooseOption(page.getByRole('combobox', { name: 'Davr' }), 'month');
  await expect(table.getByRole('row', { name: 'QA portativ UTT 1' })).toBeVisible();
  await chooseOption(district, '_unassigned');
  await expect(table.getByRole('row', { name: 'QA tumansiz EKG 1' })).toBeVisible();
  await expect(table.getByText('QA portativ UTT')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Tilni o‘zgartirish' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Статистика');
  // Ro‘yxat faqat ochilganda chiziladi — variantning kirillcha nomi shu yerda.
  await district.click();
  await expect(
    page.getByRole('listbox').getByRole('option', { name: 'Норин тумани', exact: true }),
  ).toHaveCount(1);
  await district.press('Escape');
  await expect(page.getByText('QA tumansiz EKG', { exact: true })).toBeVisible();
});

test('paginates the selected district without losing the selection', async ({ page, request }) => {
  const pageSize = STATISTICS_NAME_PAGE_SIZE;
  // Use a district with no seeded orders so the result has one overflow row.
  const districtId = 'mingbuloq-tumani';
  for (let i = 0; i <= pageSize; i++) {
    const order = await request.post('/api/equipment', {
      headers: origin,
      data: {
        name: `QA test apparati ${String(i).padStart(2, '0')}`,
        phone: '+998901110845',
        organizationName: 'QA Mingbuloq muassasasi',
        organizationDistrictId: districtId,
      },
    });
    expect(order.status()).toBe(201);
  }
  await page.goto('/?view=statistics');
  const district = page.getByRole('combobox', { name: 'Tuman yoki shahar' });
  await chooseOption(district, districtId);
  const names = page.getByRole('table', { name: 'Qurilma turlari va modellari' });
  await expect(names.locator('tbody tr')).toHaveCount(pageSize);
  await expect(page.getByText('Sahifa 1 / 2')).toBeVisible();
  await page.getByRole('button', { name: 'Keyingi', exact: true }).click();
  await expect(names.locator('tbody tr')).toHaveCount(1);
  await expect(names.getByRole('row', { name: `QA test apparati ${pageSize} 1` })).toBeVisible();
  await expect(page.getByText('Sahifa 2 / 2')).toBeVisible();
  await expect(district).toHaveAttribute('data-value', districtId);
  await page.getByRole('button', { name: 'Oldingi', exact: true }).click();
  await expect(names.locator('tbody tr')).toHaveCount(pageSize);
});

test('a worker neither sees administrator menu items nor loads statistics by URL', async ({
  browser,
  request,
}) => {
  const credentials = { phone: '+998979700856', password: 'MetricsDemo2026!' };
  expect(
    (
      await request.post('/api/workers', {
        headers: origin,
        data: { ...credentials, fullName: 'QA metrics worker', role: 'worker' },
      })
    ).status(),
  ).toBe(201);
  const worker = await browser.newContext({ baseURL: origin.Origin });
  try {
    expect(
      (
        await worker.request.post('/api/auth/login', { headers: origin, data: credentials })
      ).status(),
    ).toBe(200);
    const page = await worker.newPage();
    const calls: string[] = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname.startsWith('/api/admin/')) calls.push(req.url());
    });
    await page.goto('/?view=statistics');
    await expect(
      page.getByRole('heading', {
        name: 'Bu amal uchun administrator huquqi kerak.',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'BOSHQARUV' })).toHaveCount(0);
    expect((await worker.request.get('/api/admin/statistics')).status()).toBe(403);
    expect(calls).toEqual([]);
  } finally {
    await worker.close();
  }
});
