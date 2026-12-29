import { test, expect, type Request } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import type { Equipment } from '../../lib/types';

const baseURL = 'http://localhost:3000';
const headers = { Origin: baseURL };

test('archive, restore and QR scanning keep their scopes without a redirect loop', async ({
  page,
  request,
  browser,
}) => {
  const initial = await readFile('.data/demo.json', 'utf8');
  const publicContext = await browser.newContext({ baseURL });
  let device: Equipment | undefined;
  try {
    const created = await request.post('/api/equipment', {
      headers,
      data: { name: 'QA Archive Browser Device', phone: '+998909998877' },
    });
    expect(created.status()).toBe(201);
    device = (await created.json()) as Equipment;

    // Archive through the real details UI, not only through the repository API.
    await page.goto('/?modal=equipment&id=' + device.id);
    const activeDialog = page.getByRole('dialog');
    await activeDialog.getByRole('heading', { name: device.name }).waitFor();
    await activeDialog.getByRole('button', { name: 'Qurilmani arxivlash', exact: true }).click();
    const archiveResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/equipment/' + device!.id) &&
        response.request().method() === 'PATCH',
    );
    await activeDialog
      .locator('.archive-confirmation')
      .getByRole('button', { name: 'Arxiv', exact: true })
      .click();
    expect((await archiveResponse).ok()).toBe(true);
    await expect(activeDialog).toHaveCount(0);

    await page.goto('/?view=archive');
    const archivedRow = page.locator('tbody tr').filter({ hasText: device.name });
    await expect(archivedRow).toBeVisible();
    await page.goto('/?view=equipment');
    await expect(page.locator('tbody tr').filter({ hasText: device.name })).toHaveCount(0);

    // Phones reach the archive through the existing mobile menu; the table and
    // its navigation must not introduce horizontal page overflow.
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('/?view=archive');
    const archivedMobileItem = page
      .locator('.mobile-equipment-item')
      .filter({ hasText: device.name });
    await expect(archivedMobileItem).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.locator('.mobile-menu-button').click();
    await page.locator('.sidebar-nav').getByRole('button', { name: 'Arxiv', exact: true }).click();
    await expect(page).toHaveURL(baseURL + '/?view=archive');
    await expect(archivedMobileItem).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });

    device = (await (
      await request.get('/api/equipment/' + device.id + '?archived=true')
    ).json()) as Equipment;
    expect(device.archivedAt).toBeTruthy();

    const publicApi = await publicContext.request.get('/api/public/' + device.publicToken);
    expect(publicApi.status()).toBe(200);
    expect(await publicApi.json()).not.toHaveProperty('archivedAt');
    const publicPage = await publicContext.newPage();
    const publicResponse = await publicPage.goto('/q/' + device.publicToken + '?public=1');
    expect(publicResponse?.status()).toBe(200);
    expect(await publicResponse?.text()).not.toContain('archivedAt');
    await expect(publicPage.locator('.public-layout:visible')).toBeVisible();

    // A signed-in customer QR visit must settle on the archive modal. Count
    // document requests as well as asserting the URL so a refresh loop fails.
    const qrDocuments: string[] = [];
    const collectDocument = (entry: Request) => {
      if (entry.isNavigationRequest() && entry.resourceType() === 'document')
        qrDocuments.push(entry.url());
    };
    page.on('request', collectDocument);
    await page.goto('/q/' + device.publicToken);
    await page.waitForURL(
      (url) => url.pathname === '/' && url.searchParams.get('modal') === 'archive-equipment',
    );
    const archiveDialog = page.getByRole('dialog');
    await archiveDialog.getByRole('heading', { name: device.name }).waitFor();
    await expect(archiveDialog.locator('.archive-badge')).toBeVisible();
    await expect(
      archiveDialog.getByRole('button', { name: 'Arxivdan chiqarish', exact: true }),
    ).toBeVisible();
    await expect(archiveDialog.locator('.detail-edit, .detail-delete, .status-editor')).toHaveCount(
      0,
    );
    await page.waitForTimeout(500);
    expect(qrDocuments).toHaveLength(2);
    page.off('request', collectDocument);

    // Manual entry and camera detection share this resolver callback. Stale
    // operational filters must not leak into the archive route.
    await page.goto(
      '/?view=equipment&q=stale&status=ready&created=today&organizationId=57bd0e6a-5543-4f28-a89d-20833d50401d&modal=scan',
    );
    await page.getByPlaceholder('Masalan, 000036 yoki UXA341').fill(device.shortId);
    await page.getByRole('button', { name: 'Qurilmani topish', exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get('modal') === 'archive-equipment');
    const scanUrl = new URL(page.url());
    expect(scanUrl.searchParams.get('view')).toBe('archive');
    for (const key of ['q', 'status', 'created', 'organizationId', 'page', 'sort'])
      expect(scanUrl.searchParams.has(key)).toBe(false);
    await expect(
      page.getByRole('dialog').getByRole('heading', { name: device.name }),
    ).toBeVisible();

    const restoreResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/equipment/' + device!.id) &&
        response.request().method() === 'PATCH',
    );
    await page.getByRole('button', { name: 'Arxivdan chiqarish', exact: true }).click();
    expect((await restoreResponse).ok()).toBe(true);
    await page.waitForURL(
      (url) => url.searchParams.get('view') === 'archive' && !url.searchParams.has('modal'),
    );
    await expect(page.locator('tbody tr').filter({ hasText: device.name })).toHaveCount(0);
    const archivedList = await (await request.get('/api/equipment?archived=true')).json();
    expect(archivedList.items.some((item: Equipment) => item.id === device!.id)).toBe(false);

    // Client-side navigation must not reuse the pre-archive detail cache.
    await page.locator('.sidebar-nav').getByRole('button', { name: 'Qurilmalar' }).click();
    const restoredRow = page.locator('tbody tr').filter({ hasText: device.name });
    await expect(restoredRow).toBeVisible();
    await restoredRow.click();
    await page.waitForURL((url) => url.searchParams.get('modal') === 'equipment');
    const clientRestoredDialog = page.getByRole('dialog');
    await expect(clientRestoredDialog.getByRole('heading', { name: device.name })).toBeVisible();
    await expect(clientRestoredDialog.locator('.archive-badge')).toHaveCount(0);
    await expect(
      clientRestoredDialog.getByRole('button', { name: 'Tahrirlash', exact: true }),
    ).toBeVisible();

    // Restoring also preserves the original public QR URL and staff behavior.
    await page.goto('/q/' + device.publicToken);
    await page.waitForURL((url) => url.searchParams.get('modal') === 'equipment');
    const restoredDialog = page.getByRole('dialog');
    await expect(restoredDialog.getByRole('heading', { name: device.name })).toBeVisible();
    await expect(
      restoredDialog.getByRole('button', { name: 'Tahrirlash', exact: true }),
    ).toBeVisible();
    await expect(restoredDialog.locator('.archive-badge')).toHaveCount(0);
  } finally {
    await publicContext.close();
    await writeFile('.data/demo.json', initial);
  }
});

test('archive several selected devices from the same selection bar', async ({ page, request }) => {
  const initial = await readFile('.data/demo.json', 'utf8');
  const devices: Equipment[] = [];
  try {
    for (const name of ['QA Bulk Archive One', 'QA Bulk Archive Two']) {
      const created = await request.post('/api/equipment', {
        headers,
        data: { name, phone: '+998909998878' },
      });
      expect(created.status()).toBe(201);
      devices.push((await created.json()) as Equipment);
    }

    await page.goto('/?view=equipment&q=QA+Bulk+Archive');
    const rows = page.locator('tbody tr').filter({ hasText: 'QA Bulk Archive' });
    await expect(rows).toHaveCount(2);
    for (const device of devices) {
      const row = page.locator('tbody tr').filter({ hasText: device.name });
      await row.locator('input[type="checkbox"]').check();
    }
    await expect(page.locator('.label-select-bar')).toContainText('2');
    await page.getByRole('button', { name: 'Tanlanganlarni arxivlash', exact: true }).click();
    const confirmation = page.locator('.bulk-archive-confirmation');
    await expect(confirmation).toBeVisible();

    const archiveResponses = devices.map((device) =>
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/equipment/' + device.id) &&
          response.request().method() === 'PATCH',
      ),
    );
    await confirmation.getByRole('button', { name: 'Arxiv', exact: true }).click();
    for (const response of archiveResponses) expect((await response).ok()).toBe(true);

    await expect(rows).toHaveCount(0);
    await expect(page.locator('.label-select-bar')).toHaveCount(0);
    const archived = await (
      await request.get('/api/equipment?archived=true&search=QA+Bulk+Archive')
    ).json();
    expect(archived.items.map((item: Equipment) => item.id)).toEqual(
      expect.arrayContaining(devices.map((device) => device.id)),
    );
    const active = await (await request.get('/api/equipment?search=QA+Bulk+Archive')).json();
    const activeIds = active.items.map((item: Equipment) => item.id);
    for (const device of devices) expect(activeIds).not.toContain(device.id);
  } finally {
    await writeFile('.data/demo.json', initial);
  }
});
