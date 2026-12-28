import { expect, test } from '@playwright/test';

test('shows Ustaxona branding on login, the application and public QR pages', async ({
  browser,
  page,
  request,
}) => {
  const anonymous = await browser.newContext({
    baseURL: 'http://localhost:3000',
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1440, height: 900 },
  });
  try {
    const login = await anonymous.newPage();
    await login.goto('/login', { waitUntil: 'networkidle' });
    await expect(login).toHaveTitle('Ustaxona: servis markazi boshqaruvi');
    await expect(login.locator('.login-story .brand')).toContainText('Ustaxona');
    await expect(login.locator('.login-story .brand img')).toHaveAttribute(
      'src',
      '/icons/icon.svg?v=ustaxona-2',
    );
    expect(
      await login
        .locator('.login-story .brand img')
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    ).toBeGreaterThan(0);
  } finally {
    await anonymous.close();
  }

  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page).toHaveTitle('Ustaxona: servis markazi boshqaruvi');
  await expect(page.locator('.sidebar-logo a')).toHaveAccessibleName('Ustaxona');
  await expect(page.locator('.sidebar-logo .brand')).toContainText('Ustaxona');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.json?v=ustaxona-2',
  );
  await page.goto('/?view=reports', { waitUntil: 'networkidle' });
  await expect(page.getByText('USTAXONA TAHLILI')).toBeVisible();
  await page.goto('/?view=equipment', { waitUntil: 'networkidle' });
  await expect(page.locator('.table-pagination')).toContainText('dan');
  await expect(page.locator('.table-pagination')).toContainText('gacha');

  const bootstrap = await (await request.get('/api/bootstrap')).json();
  const repairing = bootstrap.equipment.items.find(
    (item: { status: string }) => item.status === 'repairing',
  );
  expect(repairing).toBeTruthy();
  await page.goto(`/q/${repairing.publicToken}?public=1`, { waitUntil: 'networkidle' });
  await expect(page).toHaveTitle('Qurilma holati · Ustaxona');
  await expect(page.locator('.public-top a')).toHaveAccessibleName('Ustaxona');
  await expect(page.locator('.public-footer')).toContainText('Vebox tomonidan boshqariladi');
  await expect(page.locator('.public-footer a[href="https://vebox.uz"]')).toContainText('Vebox');
  await expect(page.locator('.public-timeline')).toContainText('Kutilmoqda');
});

test('Cyrillic translations retain technical terms and persist after reload', async ({ page }) => {
  await page.goto('/?view=settings&tab=workspace', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Tilni o‘zgartirish' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'uz-Cyrl');
  // The label-print card is hidden from settings, so nothing about the printer
  // leaks into the Cyrillic workspace page.
  await expect(page.getByTestId('print-setup-hint')).toHaveCount(0);
  await expect(page.locator('.spare-parts-panel')).toContainText('Эҳтиёт қисмлар');
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'uz-Cyrl');
  await page.goto('/?view=equipment', { waitUntil: 'networkidle' });
  await expect(page.getByRole('button', { name: 'QR сканерлаш', exact: true })).toBeVisible();
  await expect(page.locator('.table-pagination')).toContainText('дан');
  await expect(page.locator('.table-pagination')).toContainText('гача');
  const missing = await page.goto('/missing-page', { waitUntil: 'networkidle' });
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Бу саҳифа топилмади.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Иш майдонига қайтиш' })).toBeVisible();
});

test('the longer wordmark fits the sidebar at mobile and tablet widths', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/?view=settings', { waitUntil: 'networkidle' });
  await page.getByTestId('text-size-large').click();
  await page.getByRole('button', { name: 'ASOSIY MENYU', exact: true }).click();
  const brand = page.locator('.sidebar-logo .brand');
  const close = page.locator('.sidebar-mobile-close');
  const brandBox = await brand.boundingBox();
  const closeBox = await close.boundingBox();
  expect(brandBox).not.toBeNull();
  expect(closeBox).not.toBeNull();
  expect(brandBox!.x + brandBox!.width).toBeLessThanOrEqual(closeBox!.x);
  await close.click();

  for (const width of [768, 960, 1200]) {
    await page.setViewportSize({ width, height: 800 });
    const sidebarBox = await page.locator('.sidebar').boundingBox();
    const wordmark = await brand.boundingBox();
    expect(sidebarBox).not.toBeNull();
    expect(wordmark).not.toBeNull();
    expect(wordmark!.x + wordmark!.width).toBeLessThanOrEqual(sidebarBox!.x + sidebarBox!.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('versioned PWA assets replace the old cache and work offline', async ({ page, context }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.evaluate(async () => {
    const old = await caches.open('xolt-static-v2');
    await old.put('/offline.html', new Response('old brand'));
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
    const worker = registration.installing || registration.waiting;
    if (worker && worker.state !== 'activated') {
      await new Promise<void>((resolve, reject) => {
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated') resolve();
          if (worker.state === 'redundant') reject(new Error('Service worker installation failed'));
        });
      });
    }
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? ''))
    .toContain('/sw.js');
  const cached = await page.evaluate(async () => {
    await fetch('/api/bootstrap');
    const cacheNames = await caches.keys();
    const core = await caches.open('ustaxona-static-v5');
    const paths = (await core.keys()).map((request) => {
      const url = new URL(request.url);
      return url.pathname + url.search;
    });
    return { cacheNames, paths };
  });
  expect(cached.cacheNames).toContain('ustaxona-static-v5');
  expect(cached.cacheNames).not.toContain('xolt-static-v2');
  expect(cached.paths).toContain('/offline.html?v=ustaxona-2');
  expect(cached.paths).toContain('/icons/icon.svg?v=ustaxona-2');
  expect(cached.paths.some((path) => path.startsWith('/api/'))).toBe(false);

  try {
    await context.setOffline(true);
    await page.goto('/offline-check');
    await expect(page).toHaveTitle('Internet aloqasi yo‘q · Ustaxona');
    await expect(page.getByRole('heading', { name: 'Internet aloqasi yo‘q' })).toBeVisible();
    await expect(page.locator('.logo img')).toHaveAttribute('src', '/icons/icon.svg?v=ustaxona-2');
    expect(
      await page.locator('.logo img').evaluate((img: HTMLImageElement) => img.naturalWidth),
    ).toBeGreaterThan(0);
    await page.evaluate(() => {
      localStorage.setItem('xolt.preferences.v1', JSON.stringify({ locale: 'cyrl' }));
    });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'uz-Cyrl');
    await expect(page).toHaveTitle('Интернет алоқаси йўқ · Ustaxona');
    await expect(page.getByRole('heading', { name: 'Интернет алоқаси йўқ' })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
