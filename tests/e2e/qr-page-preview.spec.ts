import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { DEFAULT_QR_PAGE_SETTINGS, type Equipment, type Workspace } from '../../lib/types';
import { chooseOption } from './select-helpers';

const baseURL = 'http://localhost:3000';
const headers = { Origin: baseURL };

test('QR settings preview the customer page before saving and match it after saving', async ({
  page,
  browser,
  request,
}) => {
  const initial = await readFile('.data/demo.json', 'utf8');
  const customerContext = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const { workspace } = (await (await request.get('/api/bootstrap')).json()) as {
      workspace: Workspace;
    };
    const originalName = workspace.name;
    expect(
      (
        await request.patch('/api/settings', {
          headers,
          data: {
            name: originalName,
            city: workspace.city,
            requireHandoverPhoto: workspace.requireHandoverPhoto,
            qrSettings: DEFAULT_QR_PAGE_SETTINGS,
          },
        })
      ).ok(),
    ).toBe(true);
    const upload = await request.post('/api/uploads', {
      headers,
      multipart: {
        kind: 'equipment',
        image: {
          name: 'sample.png',
          mimeType: 'image/png',
          buffer: await readFile('public/icons/icon-192.png'),
        },
      },
    });
    expect(upload.status()).toBe(201);
    const intake = await request.post('/api/equipment', {
      headers,
      data: { name: 'QA customer QR', phone: '+998909990022', photoId: (await upload.json()).id },
    });
    expect(intake.status()).toBe(201);
    const { publicToken } = (await intake.json()) as Equipment;

    const customer = await customerContext.newPage();
    await customer.goto('/q/' + publicToken);
    const live = customer.locator('.public-layout:visible');
    await expect(live.locator('.public-photo')).toBeVisible();
    await expect(live.locator('.public-accepted')).toBeVisible();
    await expect(live.locator('.public-timeline li')).toHaveCount(4);

    const requests: string[] = [];
    page.on('request', (req) => requests.push(`${req.method()} ${new URL(req.url()).pathname}`));
    await page.goto('/?view=settings&tab=workspace');
    const panel = page.getByRole('region', { name: 'QR holat sahifasi' });
    const preview = panel.getByTestId('qr-page-preview');
    const sample = preview.locator('.public-layout');
    await expect(sample).toHaveClass(/theme-clinical/);
    await expect(sample.locator('.public-title')).toHaveText('Qurilma holati');
    await expect(sample.locator('.public-status')).toContainText('Tayyor');
    await expect(sample.locator('.public-timeline li')).toHaveCount(4);
    await expect(sample.locator('.public-accepted')).toContainText('Namuna xodim');
    const samplePhoto = sample.locator('.public-photo');
    await expect(samplePhoto).toBeVisible();
    await expect
      .poll(() => samplePhoto.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await expect(sample.locator('a[href], button')).toHaveCount(0);
    expect((await preview.boundingBox())!.x).toBeGreaterThan(
      (await panel.getByLabel('Sahifa dizayni').boundingBox())!.x,
    );
    expect((await sample.locator('.public-card').boundingBox())!.width).toBeLessThan(
      (await live.locator('.public-card').boundingBox())!.width,
    );

    const updatedName = 'QR namuna servis markazi';
    await page.getByLabel('Markaz nomi').fill(updatedName);
    await expect(sample.locator('.public-card-heading .eyebrow')).toHaveText(updatedName);
    await chooseOption(panel.getByLabel('Sahifa dizayni'), 'minimal');
    const toggles = [
      'Qurilma rasmini ko‘rsatish',
      'Ta’mirlash bosqichlarini ko‘rsatish',
      'Qabul qilgan xodimni ko‘rsatish',
    ];
    for (const name of toggles) await panel.getByRole('switch', { name }).click();
    const hiddenSections = '.public-photo, .public-accepted, .public-timeline';
    await expect(sample.locator(hiddenSections)).toHaveCount(0);
    await expect(sample.locator('.public-device .device-art')).toBeVisible();
    await expect(sample).toHaveClass(/theme-minimal/);
    expect(
      requests.filter((entry) => /(?:\/api\/public\/| \/q\/|PATCH \/api\/settings)/.test(entry)),
    ).toEqual([]);

    await customer.reload();
    await expect(live).toHaveClass(/theme-clinical/);
    await expect(live.locator(hiddenSections)).toHaveCount(3);
    await expect(live.locator('.public-card-heading .eyebrow')).toHaveText(originalName);
    const saved = page.waitForResponse(
      (res) => res.url().endsWith('/api/settings') && res.request().method() === 'PATCH',
    );
    await panel.getByRole('button', { name: 'Saqlash', exact: true }).click();
    expect((await saved).ok()).toBe(true);
    await customer.reload();
    await expect(live).toHaveClass(/theme-minimal/);
    await expect(live.locator(hiddenSections)).toHaveCount(0);
    await expect(live.locator('.public-card-heading .eyebrow')).toHaveText(updatedName);
    const surface = await sample.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(live).toHaveCSS('background-color', surface);

    await page.setViewportSize({ width: 320, height: 760 });
    await page.reload();
    await expect(panel.getByLabel('Sahifa dizayni')).toHaveAttribute('data-value', 'minimal');
    await expect(sample.locator(hiddenSections)).toHaveCount(0);
    // The preview stacks below the controls on a small phone without clipping.
    for (const name of toggles) await panel.getByRole('switch', { name }).click();
    await page.getByLabel('Markaz nomi').fill('Q'.repeat(120));
    await expect(sample.locator('.public-card-heading .eyebrow')).toHaveText('Q'.repeat(120));
    expect((await preview.boundingBox())!.y).toBeGreaterThan(
      (await panel.getByLabel('Sahifa dizayni').boundingBox())!.y,
    );
    expect(await sample.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await customerContext.close();
    await writeFile('.data/demo.json', initial);
  }
});
