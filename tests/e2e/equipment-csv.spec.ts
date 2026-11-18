import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('CSV analysis uses its startup catalog offline and downloads the reviewed rows', async ({
  page,
  context,
}) => {
  await page.goto('/?view=equipment');
  await page.getByRole('button', { name: 'CSV tahlili', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'CSV tahlili' });
  const file = dialog.getByLabel('CSV fayl', { exact: true });
  await expect(file).toBeAttached();
  await context.setOffline(true);
  try {
    await file.setInputFiles({
      name: 'devices.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          'Asset ID,Equipment Name,Notes',
          '0001,рентген,Replaced fuse; tested OK',
          '0002,USI,Не подлежит ремонту',
          '0003,Laser Cutter,',
        ].join('\n'),
      ),
    });
    const results = dialog.getByRole('table', { name: 'CSV natijalari' });
    await expect(results.getByRole('row', { name: /рентген/ })).toContainText('tuzatildi');
    await expect(results.getByRole('row', { name: /USI/ })).toContainText('yaroqsiz');
    await expect(results.getByRole('row', { name: /Laser Cutter/ })).toContainText(
      'Moslik tasdiqlanmadi',
    );
    await dialog.getByLabel('Faqat tekshiriladigan qatorlar').check();
    await expect(results.getByRole('row')).toHaveCount(2); // header plus the unresolved row
    const pending = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'JSON yuklab olish' }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe('devices-analysis.json');
    const report = JSON.parse(await readFile(await download.path(), 'utf8'));
    expect(report.summary).toMatchObject({
      total: 3,
      matched: 2,
      nameReview: 1,
      conditionReview: 1,
    });
    expect(report.rows[2]).toMatchObject({
      catalogId: null,
      condition: 'tuzalmadi',
      conditionReview: 'missing-evidence',
    });
  } finally {
    await context.setOffline(false);
  }
});

test('intake suggestions use the same catalog and keep custom names possible', async ({ page }) => {
  await page.goto('/?modal=add');
  const dialog = page.getByRole('dialog');
  const input = dialog.getByRole('combobox', { name: 'Qurilma nomi' });
  await input.fill('УЗИ');
  await expect(dialog.getByRole('option', { name: /Stationary Ultrasound Machine/ })).toBeVisible();
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input).toHaveValue('Statsionar ultratovush diagnostika apparati');
  await input.fill('Custom device outside reference #5275');
  await expect(input).toHaveValue('Custom device outside reference #5275');
});
