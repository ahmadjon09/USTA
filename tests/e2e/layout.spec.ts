import { test, expect } from '@playwright/test';

for (const viewport of [
  { name: 'desktop', width: 1440, height: 820 },
  { name: 'mobile', width: 360, height: 740 },
]) {
  test(`${viewport.name}: Settings CSS loads and header stays sticky without covering overlays`, async ({
    page,
  }) => {
    const errors: string[] = [],
      failedStyles: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
      if (response.url().includes('.css') && response.status() >= 400)
        failedStyles.push(response.url());
    });
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/?view=settings', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('settings-page')).toHaveAttribute('data-style-version', '2');
    expect(
      await page
        .locator('.settings-appearance-grid')
        .evaluate((el) => getComputedStyle(el).display),
    ).toBe('grid');
    expect(
      await page
        .locator('.preferences-section')
        .first()
        .evaluate((el) => getComputedStyle(el).borderRadius),
    ).toBe('13px');
    expect(
      await page.getByTestId('date-format').evaluate((el) => getComputedStyle(el).minHeight),
    ).toBe('46px');

    // All three tabs remain accessible at a large text size, including on 360px screens.
    await page.getByTestId('text-size-large').click();
    await expect(page.locator('html')).toHaveAttribute('data-text-size', 'large');
    for (const tab of await page.getByRole('tab').all()) {
      const box = await tab.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    await expect
      .poll(() =>
        page.getByTestId('app-header').evaluate((el) => Math.abs(el.getBoundingClientRect().top)),
      )
      .toBeLessThan(1);
    await expect(
      page.getByRole('button', { name: 'Sozlamalarni ochish', exact: true }),
    ).toBeInViewport();

    await page.getByRole('button', { name: 'Bildirishnomalar', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(
      await page.getByTestId('app-header').evaluate((el) => {
        const box = el.getBoundingClientRect();
        return !!document.elementFromPoint(box.x + 20, box.y + 20)?.closest('.modal-overlay');
      }),
    ).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    if (viewport.name === 'mobile') {
      await page.getByRole('button', { name: 'ASOSIY MENYU', exact: true }).click();
      await expect(page.locator('.sidebar')).toHaveClass(/open/);
      expect(
        await page.evaluate(() => !!document.elementFromPoint(25, 25)?.closest('.sidebar.open')),
      ).toBe(true);
      await page.locator('.sidebar-mobile-close').click();
      await expect(page.locator('.sidebar')).not.toHaveClass(/open/);
    }

    await page.getByRole('button', { name: 'Sozlamalarni ochish', exact: true }).click();
    const appearance = page.getByRole('tab', { name: 'Ko‘rinish', exact: true });
    await appearance.focus();
    await appearance.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Servis markazi', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(
      await page
        .locator('.settings-panel')
        .first()
        .evaluate((el) => getComputedStyle(el).borderRadius),
    ).toBe('13px');
    // The label-print card is hidden from the settings page on request.
    await expect(page.getByTestId('label-orientation')).toHaveCount(0);
    await expect(page.getByTestId('print-setup-hint')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(failedStyles, 'Stylesheets must load on a cold page').toEqual([]);
    expect(errors, 'No runtime/hydration errors').toEqual([]);
  });
}
