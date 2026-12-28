import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import ExcelJS from 'exceljs';
import { readFile, writeFile } from 'node:fs/promises';
import { chooseOption } from './select-helpers';
let backup: string;
test.beforeAll(async ({ request }) => {
  await request.get('/');
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});
let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors, 'No browser runtime or hydration errors').toEqual([]));
const settings = async (page: Page) => {
  await page.getByRole('button', { name: 'Sozlamalarni ochish', exact: true }).click();
  await expect(page.getByTestId('date-format')).toBeVisible();
};
const view = async (page: Page, name: string) => {
  await page.locator('.sidebar-nav').getByRole('button', { name }).click();
};

test('all six pages, settings tabs, dialogs, Back and Forward work', async ({ page }) => {
  await page.goto('/');
  for (const [label, heading] of [
    ['Qurilmalar', 'Qurilmalar'],
    ['Tashkilotlar', 'Tashkilotlar'],
    ['Xodimlar', 'Xodimlar'],
    ['Hisobotlar', 'Hisobotlar'],
    ['Sozlamalar', 'Sozlamalar'],
    ['Umumiy ko‘rinish', 'Har bir qurilma nazoratda.'],
  ]) {
    await view(page, label);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
  }
  await page.goBack();
  await expect(page.getByTestId('date-format')).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(3);
  await expect(page.getByRole('tab', { name: 'Printer', exact: true })).toHaveCount(0);
  for (const label of ['Servis markazi', 'Xavfsizlik', 'Ko‘rinish']) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    await expect(page.getByRole('tab', { name: label, exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  }
  await view(page, 'Qurilmalar');
  await page.getByRole('button', { name: 'Qurilma qo‘shish', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goForward();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Yopish', exact: true }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Bildirishnomalar', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mening profilim', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('formats persist immediately, apply to all date surfaces and public QR, and reset', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await settings(page);
  await chooseOption(page.getByTestId('date-format'), 'yyyy-MM-dd');
  await chooseOption(page.getByTestId('time-format'), '12h');
  await page.getByTestId('show-seconds').click();
  await page.getByTestId('relative-time').click();
  await page.getByTestId('font-serif').click();
  await page.getByTestId('text-size-large').click();
  await chooseOption(page.getByTestId('text-weight'), 'medium');
  await chooseOption(page.getByTestId('density'), 'compact');
  await expect(page.getByTestId('date-preview')).toHaveText('2026-10-22');
  await expect(page.getByTestId('time-preview')).toHaveText('02:45:30 PM');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('xolt.preferences.v1')!));
  expect(saved).toMatchObject({
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '12h',
    showSeconds: true,
    fontFamily: 'serif',
    textSize: 'large',
    textWeight: 'medium',
    density: 'compact',
    relativeTime: false,
  });
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByTestId('date-format')).toHaveAttribute('data-value', 'yyyy-MM-dd');
  await expect(page.getByTestId('time-preview')).toHaveText('02:45:30 PM');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'large');
  expect(await page.locator('body').evaluate((el) => getComputedStyle(el).fontFamily)).toContain(
    'Georgia',
  );
  await view(page, 'Qurilmalar');
  await expect(page.locator('.date-value').first()).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
  await expect(
    page.locator('.equipment-table tbody td.date-col .table-secondary').first(),
  ).toHaveText(/^\d{2}:\d{2}:\d{2} (AM|PM)$/);
  await page.locator('.equipment-table tbody tr').first().click();
  await expect(
    page
      .getByRole('dialog')
      .locator('dd')
      .filter({ hasText: /\d{4}-\d{2}-\d{2}, \d{2}:\d{2}:\d{2}/ })
      .first(),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await view(page, 'Xodimlar');
  await expect(page.locator('.team-footer > span').first()).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
  await view(page, 'Hisobotlar');
  await expect(page.locator('.activity-time').first()).toHaveText(/^\d{4}-\d{2}-\d{2},/);
  const data = await (await request.get('/api/bootstrap')).json();
  await page.goto('/q/' + data.equipment.items[0].publicToken + '?public=1');
  await expect(page.locator('.public-timeline small').first()).toHaveText(
    /^\d{4}-\d{2}-\d{2}, \d{2}:\d{2}:\d{2} (AM|PM)$/,
  );
  await page.goto('/?view=settings');
  await page.getByRole('button', { name: 'Standartga qaytarish', exact: true }).click();
  await expect(page.getByTestId('date-format')).toHaveAttribute('data-value', 'dd.MM.yyyy');
  await expect(page.getByTestId('time-format')).toHaveAttribute('data-value', '24h');
  await expect(page.getByTestId('date-preview')).toHaveText('22.10.2026');
});

test('local settings make no API writes and synchronize across tabs', async ({ page, context }) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/') && ['PATCH', 'POST', 'DELETE'].includes(request.method()))
      writes.push(request.url());
  });
  await page.goto('/?view=settings');
  const second = await context.newPage();
  second.on('pageerror', (error) => errors.push(error.message));
  try {
    await second.goto('/');
    await chooseOption(page.getByTestId('date-format'), 'dd/MM/yyyy');
    await page.getByTestId('font-system').click();
    await page.getByRole('button', { name: 'Sozlamalarni saqlash', exact: true }).click();
    await expect(second.locator('.date-value').first()).toHaveText(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(writes).toEqual([]);
  } finally {
    await second.close();
  }
});

test('blocked localStorage does not break preferences, pages, or modals', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Blocked in iframe', 'SecurityError');
      },
    }),
  );
  await page.goto('/');
  await settings(page);
  await expect(
    page.getByText('Brauzer mahalliy xotirani cheklagan', { exact: true }),
  ).toBeVisible();
  await chooseOption(page.getByTestId('date-format'), 'yyyy-MM-dd');
  await expect(page.getByTestId('date-preview')).toHaveText('2026-10-22');
  await view(page, 'Qurilmalar');
  await expect(page.locator('.date-value').first()).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
  await page.getByRole('button', { name: 'Qurilma qo‘shish', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await settings(page);
  await expect(page.getByTestId('date-format')).toHaveAttribute('data-value', 'yyyy-MM-dd');
});

test('denied History APIs retain interactive pages, filters and dialogs', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    window.history.pushState = () => {
      throw new DOMException('Blocked', 'SecurityError');
    };
    window.history.replaceState = () => {
      throw new DOMException('Blocked', 'SecurityError');
    };
  });
  await settings(page);
  await chooseOption(page.getByTestId('date-format'), 'dd/MM/yyyy');
  await view(page, 'Qurilmalar');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Qurilmalar');
  await page.getByRole('button', { name: 'Qurilma qo‘shish', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Yopish', exact: true }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page
    .locator('.status-tabs')
    .getByRole('button', { name: /Tayyor/ })
    .click();
  await expect(page.locator('.status-tabs button.active')).toContainText('Tayyor');
});

test('cross-origin sandboxed iframe stays interactive', async ({ page }) => {
  let server: Server | undefined;
  try {
    server = createServer((_, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(
        '<!doctype html><iframe title="xolt preview" sandbox="allow-scripts allow-same-origin allow-forms" src="http://localhost:3000/" style="width:1200px;height:900px;border:0"></iframe>',
      );
    });
    await new Promise<void>((resolve) => server!.listen(0, '0.0.0.0', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server port');
    await page.goto('http://localhost:' + address.port);
    const frame = page.frameLocator('iframe');
    await frame.getByRole('button', { name: 'Sozlamalarni ochish', exact: true }).click();
    await chooseOption(frame.getByTestId('date-format'), 'yyyy-MM-dd');
    await expect(frame.getByTestId('date-preview')).toHaveText('2026-10-22');
    await frame.locator('.sidebar-nav').getByRole('button', { name: 'Qurilmalar' }).click();
    await frame.getByRole('button', { name: 'Qurilma qo‘shish', exact: true }).first().click();
    await expect(frame.getByRole('dialog')).toBeVisible();
    await frame.getByRole('button', { name: 'Yopish', exact: true }).last().click();
    await expect(frame.getByRole('dialog')).toHaveCount(0);
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
});

test('mobile settings stay reachable and do not overflow at largest text size', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await settings(page);
  await page.getByTestId('text-size-large').click();
  await page.getByTestId('font-serif').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Sozlamalarni saqlash', exact: true }).click();
  await page.getByRole('button', { name: 'ASOSIY MENYU', exact: true }).click();
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: 'Sozlamalar', exact: true })
    .click();
  await expect(page.locator('.sidebar')).not.toHaveClass(/open/);
  await expect(page.getByTestId('date-format')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Excel download uses the selected date/time and shifted UTC+5 values', async ({
  page,
  request,
}, testInfo) => {
  await page.goto('/?view=settings');
  await chooseOption(page.getByTestId('date-format'), 'yyyy-MM-dd');
  await chooseOption(page.getByTestId('time-format'), '12h');
  await page.getByTestId('show-seconds').click();
  await view(page, 'Hisobotlar');
  await page.getByRole('button', { name: 'Excelga eksport', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // The dialog now defaults to "this month"; pick the full history so the
  // sheet is directly comparable with the unfiltered API snapshot.
  await page.getByRole('dialog').getByRole('radio', { name: 'Barcha vaqt', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Excel faylni yuklash', exact: true })
    .click();
  const download = await pending,
    path = testInfo.outputPath('ustaxona-formats.xlsx');
  expect(download.suggestedFilename()).toMatch(/^ustaxona-\d{4}-\d{2}-\d{2}-all-history\.xlsx$/);
  await download.saveAs(path);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  expect(workbook.creator).toBe('Ustaxona');
  const cell = workbook.worksheets[0].getRow(2).getCell(10);
  expect(cell.numFmt).toBe('yyyy-mm-dd hh:mm:ss AM/PM');
  const exported = await (await request.get('/api/export')).json();
  expect((cell.value as Date).getTime()).toBe(
    new Date(exported.items[0].createdAt).getTime() + 5 * 3600000,
  );
});

test('workspace Save is functional while display preferences remain device-local', async ({
  page,
  request,
}) => {
  await page.goto('/?view=settings');
  await page.getByRole('tab', { name: 'Servis markazi', exact: true }).click();
  await page.locator('.settings-panel form input').first().fill('Ustaxona QA servis markazi');
  const result = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/settings') && response.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Saqlash', exact: true }).click();
  expect((await result).status()).toBe(200);
  await expect(page.locator('.workspace-copy strong')).toHaveText('Ustaxona QA servis markazi');
  expect((await (await request.get('/api/bootstrap')).json()).workspace.name).toBe(
    'Ustaxona QA servis markazi',
  );
});

test('workers can change local formats but cannot change workspace settings', async ({
  browser,
  request,
}) => {
  const created = await request.post('/api/workers', {
    headers: { Origin: 'http://localhost:3000' },
    data: {
      fullName: 'QA format worker',
      phone: '+998979700101',
      password: 'FormatWorker2026!',
      role: 'worker',
    },
  });
  expect(created.status()).toBe(201);
  const context = await browser.newContext({ baseURL: 'http://localhost:3000' });
  try {
    expect(
      (
        await context.request.post('/api/auth/login', {
          headers: { Origin: 'http://localhost:3000' },
          data: { phone: '+998979700101', password: 'FormatWorker2026!' },
        })
      ).status(),
    ).toBe(200);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/?view=settings');
    await chooseOption(page.getByTestId('date-format'), 'yyyy-MM-dd');
    await expect(page.getByTestId('date-preview')).toHaveText('2026-10-22');
    await page.getByRole('tab', { name: 'Servis markazi', exact: true }).click();
    await expect(
      page.getByText('Bu amal uchun administrator huquqi kerak.', { exact: true }),
    ).toBeVisible();
    // The label-print card is hidden on request; the spare-parts card stays.
    await expect(page.getByText('Yorliq chop etish sozlamalari')).toHaveCount(0);
    await expect(page.getByTestId('print-setup-hint')).toHaveCount(0);
    expect(
      (
        await context.request.patch('/api/settings', {
          headers: { Origin: 'http://localhost:3000' },
          data: { name: 'Forbidden change', city: 'Test', requireHandoverPhoto: false },
        })
      ).status(),
    ).toBe(403);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Ko‘rinish', exact: true }).click();
    await expect(page.getByTestId('date-format')).toHaveAttribute('data-value', 'yyyy-MM-dd');
  } finally {
    await context.close();
  }
});
