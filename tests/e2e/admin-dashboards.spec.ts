import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import {
  STATISTICS_NAME_PAGE_SIZE,
  type R2Usage,
  type SystemHealth,
} from '../../lib/admin-metrics';

const origin = { Origin: 'http://localhost:3000' };
let backup: string;
test.beforeAll(async () => {
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});

test('mobile menu opens health and refreshing updates the local image registry, not R2', async ({
  page,
  request,
}) => {
  const before: SystemHealth = await (await request.get('/api/admin/health')).json();
  const localCount = before
    .inventory!.images.filter(({ location }) => location === 'demo')
    .reduce((sum, row) => sum + row.count, 0);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: 'ASOSIY MENYU' }).click();
  await page
    .getByRole('navigation', { name: 'BOSHQARUV' })
    .getByRole('button', { name: 'Tizim holati' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tizim holati');
  await expect(page).toHaveURL(/\?view=health$/);
  await expect(
    page.getByText('Demo rejimi lokal ombordan foydalanadi. R2 ulanmagan.'),
  ).toBeVisible();
  await expect(page.getByTestId('r2-object-count')).toHaveText('—');
  await expect(page.getByText('10 GB-oy', { exact: true })).toBeVisible();
  const telegram = page.getByRole('listitem').filter({ has: page.getByText('Telegram', { exact: true }) });
  await expect(telegram.getByText('Ulanmagan', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const upload = await request.post('/api/uploads', {
    headers: origin,
    multipart: {
      kind: 'equipment',
      image: {
        name: 'test.png',
        mimeType: 'image/png',
        buffer: await readFile('public/icons/icon-192.png'),
      },
    },
  });
  expect(upload.status()).toBe(201);
  await page.getByTestId('refresh-button').click();
  const registry = page.getByRole('table', { name: 'Rasmlar reyestri' });
  await expect(
    registry
      .getByRole('row', { name: /^Lokal ombor/ })
      .getByRole('cell')
      .first(),
  ).toHaveText(String(localCount + 1));
  await expect(page.getByTestId('r2-object-count')).toHaveText('—');
  expect(errors).toEqual([]);
});

test('R2 partial, cached, failed and exact zero states have different presentations', async ({
  page,
  request,
}) => {
  const snapshot: SystemHealth = await (await request.get('/api/admin/health')).json();
  const checkedAt = '2026-11-18T08:30:00.000Z';
  let r2: R2Usage = { state: 'partial', count: 10000, bytes: 2_000_000, checkedAt, cached: true };
  await page.route('**/api/admin/health', (route) =>
    route.fulfill({ json: { ...snapshot, runtime: 'cloudflare', r2 } }),
  );
  await page.goto('/?view=health');
  const hero = page.getByRole('region', { name: 'Cloudflare R2' });
  await expect(hero.getByText('Qisman o‘qildi')).toBeVisible();
  await expect(hero.getByText('Keshlangan')).toBeVisible();
  await expect(hero.getByTestId('r2-object-count')).toHaveText(/^≥/);
  await expect(hero.getByTestId('r2-bytes')).toHaveText('≥ 2 MB');
  r2 = { state: 'error', count: null, bytes: null, checkedAt, cached: false };
  await page.getByTestId('refresh-button').click();
  await expect(hero.getByText('O‘qib bo‘lmadi', { exact: true })).toBeVisible();
  await expect(hero.getByTestId('r2-object-count')).toHaveText('—');
  await expect(hero.getByText('Keshlangan')).toHaveCount(0);
  r2 = { state: 'ok', count: 0, bytes: 0, checkedAt, cached: false };
  await page.getByTestId('refresh-button').click();
  await expect(hero.getByTestId('r2-object-count')).toHaveText('0');
  await expect(hero.getByTestId('r2-bytes')).toHaveText('0 B');
  await expect(hero.getByText('Bu yerda aniqlanmaydi')).toBeVisible();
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
  await expect(district).toHaveValue('norin-tumani');
  await expect(table.getByRole('row', { name: 'QA portativ UTT 1' })).toBeVisible();
  await expect(table.getByText('QA tumansiz EKG')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Davr' }).selectOption('month');
  await expect(table.getByRole('row', { name: 'QA portativ UTT 1' })).toBeVisible();
  await district.selectOption('_unassigned');
  await expect(table.getByRole('row', { name: 'QA tumansiz EKG 1' })).toBeVisible();
  await expect(table.getByText('QA portativ UTT')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Tilni o‘zgartirish' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Статистика');
  await expect(page.getByRole('option', { name: 'Норин тумани', exact: true })).toHaveCount(1);
  await expect(page.getByText('QA tumansiz EKG', { exact: true })).toBeVisible();
});

test('paginates the selected district without losing the selection', async ({ page, request }) => {
  const pageSize = STATISTICS_NAME_PAGE_SIZE;
  for (let i = 0; i <= pageSize; i++) {
    const order = await request.post('/api/equipment', {
      headers: origin,
      data: {
        name: `QA test apparati ${String(i).padStart(2, '0')}`,
        phone: '+998901110845',
        organizationName: 'QA Kosonsoy muassasasi',
        organizationDistrictId: 'kosonsoy-tumani',
      },
    });
    expect(order.status()).toBe(201);
  }
  await page.goto('/?view=statistics');
  const district = page.getByRole('combobox', { name: 'Tuman yoki shahar' });
  await district.selectOption('kosonsoy-tumani');
  const names = page.getByRole('table', { name: 'Qurilma turlari va modellari' });
  await expect(names.locator('tbody tr')).toHaveCount(pageSize);
  await expect(page.getByText('Sahifa 1 / 2')).toBeVisible();
  await page.getByRole('button', { name: 'Keyingi', exact: true }).click();
  await expect(names.locator('tbody tr')).toHaveCount(1);
  await expect(names.getByRole('row', { name: `QA test apparati ${pageSize} 1` })).toBeVisible();
  await expect(page.getByText('Sahifa 2 / 2')).toBeVisible();
  await expect(district).toHaveValue('kosonsoy-tumani');
  await page.getByRole('button', { name: 'Oldingi', exact: true }).click();
  await expect(names.locator('tbody tr')).toHaveCount(pageSize);
});

test('a worker neither sees administrator menu items nor loads the dashboards by URL', async ({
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
    for (const view of ['health', 'statistics']) {
      await page.goto('/?view=' + view);
      await expect(
        page.getByRole('heading', {
          name: 'Bu amal uchun administrator huquqi kerak.',
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'BOSHQARUV' })).toHaveCount(0);
      expect((await worker.request.get('/api/admin/' + view)).status()).toBe(403);
    }
    expect(calls).toEqual([]);
  } finally {
    await worker.close();
  }
});
