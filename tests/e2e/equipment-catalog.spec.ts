import { test, expect } from '@playwright/test';

test('equipment no longer opens the CSV analyzer, including from an old link', async ({ page }) => {
  await page.goto('/?view=equipment&modal=csv-analysis');
  await expect(page).toHaveURL(/\?view=equipment$/);
  await expect(page.getByRole('heading', { name: 'Qurilmalar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'CSV tahlili', exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.page-heading').getByRole('button', { name: 'Qurilma qo‘shish' }).click();
  await expect(page.getByRole('dialog', { name: 'Yangi qurilma' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Qurilmalar', exact: true })).toBeVisible();
});

test('intake suggestions still use the reference catalog and keep custom names possible', async ({
  page,
}) => {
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
