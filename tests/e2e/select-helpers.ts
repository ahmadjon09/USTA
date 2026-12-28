import { expect, type Locator } from '@playwright/test';

/**
 * Custom select helper (`components/ui/select-field.tsx`).
 *
 * Every `<Select>` in the app is an input-like combobox now — the machine value
 * lives in `data-value` and the list renders only while it is open, so
 * `selectOption()` no longer applies. These helpers do what a user does: open
 * the field, then pick an option.
 */

/** Ochilgan ro‘yxat (sahifada bir vaqtda faqat bittasi bo‘ladi). */
function openMenu(trigger: Locator) {
  return trigger.page().getByRole('listbox');
}

/** Variantni qiymati (`data-value`) bo‘yicha tanlash. */
export async function chooseOption(trigger: Locator, value: string) {
  await trigger.click();
  await openMenu(trigger).locator(`[role="option"][data-value="${value}"]`).click();
}

/** Variantni ko‘rinadigan matni bo‘yicha tanlash. */
export async function chooseOptionByLabel(trigger: Locator, label: string) {
  await trigger.click();
  await openMenu(trigger).getByRole('option', { name: label, exact: true }).click();
}

/** Ro‘yxat ochilib, barcha variantlarni ko‘rsatadi (keyin yopiladi). */
export async function openOptionCount(trigger: Locator): Promise<number> {
  await trigger.click();
  const menu = openMenu(trigger);
  const count = await menu.getByRole('option').count();
  // `press` focuses the field first, so the field really closes the list.
  await trigger.press('Escape');
  await expect(menu).toHaveCount(0);
  return count;
}
