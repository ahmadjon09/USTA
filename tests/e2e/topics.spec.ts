import { test, expect, type APIRequestContext } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import type { Equipment } from '../../lib/types';
import type { TopicsOverview } from '../../lib/topics';

const base = 'http://localhost:3000';
const headers = { Origin: base };
let backup: string;
test.beforeAll(async () => {
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});

async function receive(request: APIRequestContext, district = 'norin-tumani', withPhoto = false) {
  let photoId = null;
  if (withPhoto) {
    const upload = await request.post('/api/uploads', {
      headers,
      multipart: {
        kind: 'equipment',
        image: {
          name: 'probe.webp',
          mimeType: 'image/webp',
          buffer: await readFile('topics/public/demo/ultrasound.webp'),
        },
      },
    });
    expect(upload.status(), await upload.text()).toBe(201);
    photoId = (await upload.json()).id;
  }
  const created = await request.post('/api/equipment', {
    headers,
    data: {
      name: 'QA Medison SonoAce X8 UTT apparati',
      serialNumber: 'QA-UTT-871A',
      ownerName: 'QA Tibbiyot Muhandisi',
      phone: '+998911115501',
      organizationName: 'QA Servis muassasasi',
      organizationDistrictId: district,
      issue: 'Lineer datchikning tasvirida uzilish bor.',
      photoId,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  return (await created.json()) as Equipment;
}

function devicePath(device: Equipment) {
  return (
    '/topics/?' +
    new URLSearchParams({
      district: device.organizationDistrictId!,
      organization: device.organizationId!,
      device: device.id,
    })
  );
}

async function withinViewport(page: import('@playwright/test').Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('opens district → organization → apparatus on mobile using one staff session, then saves the repair', async ({
  page,
  request,
}) => {
  const item = await receive(request, 'norin-tumani', true);
  const counts = async () => {
    const overview = (await (await request.get('/api/topics')).json()) as TopicsOverview;
    return overview.districts.find((area) => area.id === 'norin-tumani')!.unreadCount;
  };
  const initialUnread = await counts();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/topics/');
  await expect(page.getByRole('heading', { name: 'Tumanlar', exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Tumanlarni qidirish' }).fill('Норин');
  await withinViewport(page);
  const district = page.getByRole('button', { name: 'Norin tumani', exact: true });
  await expect(district.locator('.unread-badge')).toHaveText(String(initialUnread));
  await district.click();
  await expect(page).toHaveURL(/\?district=norin-tumani$/);
  await expect(page.getByRole('heading', { name: 'Tashkilotlar', exact: true })).toBeVisible();
  const organization = page.getByRole('button', { name: 'QA Servis muassasasi', exact: true });
  await expect(organization.locator('.unread-badge')).toHaveText('1');
  await organization.click();
  const card = page.getByRole('button', { name: `${item.name} · Buyurtma #${item.orderNumber}` });
  await expect(card).toBeVisible();
  await expect(card.getByRole('img')).toHaveAttribute('src', `/api/images/${item.photoId}`);
  await expect(card).toContainText('Lineer datchikning tasvirida uzilish bor.');
  await withinViewport(page);
  await expect(card).toContainText('QA-UTT-871A');
  await card.click();
  await expect(page).toHaveURL(base + devicePath(item));
  const drawer = page.getByRole('dialog', { name: 'Qurilma ma’lumotlari' });
  await expect(drawer.getByText('QA-UTT-871A')).toBeVisible();
  await expect(drawer.getByText('QA Tibbiyot Muhandisi')).toBeVisible();
  await expect(drawer.getByRole('heading', { name: 'Ta’mirlash tarixi' })).toBeAttached();
  await withinViewport(page);
  await expect.poll(counts).toBe(initialUnread - 1);
  await drawer.getByLabel('Holat', { exact: true }).selectOption('ready');
  const repair = 'Ulagich almashtirildi, tasvir sinovdan o‘tkazildi.';
  await drawer.getByRole('textbox', { name: 'Ta’mir izohi', exact: true }).fill(repair);
  await drawer.getByRole('button', { name: 'O‘zgarishlarni saqlash' }).click();
  await expect(drawer.getByRole('status')).toContainText('O‘zgarishlar saqlandi');
  expect(await (await request.get(`/api/equipment/${item.id}`)).json()).toMatchObject({
    status: 'ready',
    repairNote: repair,
    version: item.version + 1,
  });
  await page.goBack();
  await expect(drawer).toHaveCount(0);
  await expect(card).toContainText(repair);
  await expect(card).toContainText('Tayyor');
  await page.goBack();
  await expect(organization).toBeVisible();
  await expect(organization.locator('.unread-badge')).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(base + '/topics/');
  await expect(page.getByRole('heading', { name: 'Tumanlar', exact: true })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Tumanlarni qidirish' })).toHaveValue('Норин');
});

test('requires the existing login for a direct device link and restores the real Back stack', async ({
  browser,
  request,
}) => {
  const device = await receive(request, 'chust-tumani');
  const context = await browser.newContext({
    baseURL: base,
    storageState: { cookies: [], origins: [] },
    viewport: { width: 390, height: 780 },
  });
  try {
    const page = await context.newPage();
    const deep = devicePath(device);
    await page.goto(deep);
    await expect(page).toHaveURL(base + '/login?next=' + encodeURIComponent(deep));
    await page.getByRole('button', { name: /XoltDemo2026/ }).click();
    await expect(page.locator('input[autocomplete=current-password]')).toHaveValue('XoltDemo2026!');
    await page.getByRole('button', { name: 'Tizimga kirish', exact: true }).click();
    await expect(page).toHaveURL(base + deep);
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByText('QA-UTT-871A')).toBeVisible();
    await page.reload();
    await expect(drawer.getByText('QA-UTT-871A')).toBeVisible();
    await page.goBack();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'QA Servis muassasasi' })).toBeVisible();
    await page.goForward();
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(base + '/topics/?district=chust-tumani');
  } finally {
    await context.close();
  }
});

test('keeps API fetches out of the PWA cache and browses an already loaded thread offline', async ({
  page,
  context,
  request,
}) => {
  const item = await receive(request, 'kosonsoy-tumani');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/topics/?district=kosonsoy-tumani&organization=${item.organizationId}`);
  const card = page.getByRole('button', { name: `${item.name} · Buyurtma #${item.orderNumber}` });
  await expect(card).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL))
    .toBe(base + '/topics/sw.js');
  const api = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/topics',
  );
  await page.getByRole('button', { name: 'Yangilash' }).click();
  expect((await api).fromServiceWorker()).toBe(false);
  const paths = await page.evaluate(async () => {
    const names = (await caches.keys()).filter((key) => key.startsWith('usta-topics-'));
    return (
      await Promise.all(
        names.map(async (key) =>
          (await (await caches.open(key)).keys()).map((request) => new URL(request.url).pathname),
        ),
      )
    ).flat();
  });
  expect(paths).toContain('/topics/');
  expect(paths).toContain('/topics/manifest.webmanifest');
  expect(paths.every((path) => path.startsWith('/topics/'))).toBe(true);
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  try {
    await context.setOffline(true);
    await page.goBack();
    const group = page.getByRole('button', { name: 'QA Servis muassasasi', exact: true });
    await expect(group).toBeVisible();
    await group.click();
    await expect(card).toBeVisible();
    await expect(
      page.getByText('Aloqa uzildi. Saqlangan ma’lumotlar ko‘rsatilmoqda.'),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByText('Lentani ochish uchun internetga ulaning.')).toBeVisible();
    await expect(card).toHaveCount(0);
  } finally {
    await context.setOffline(false);
  }
});

test('uses the existing handover-photo requirement and rejects stale edits', async ({
  page,
  request,
}) => {
  const item = await receive(request, 'uychi-tumani');
  const current = await request.get('/api/bootstrap');
  const { workspace } = await current.json();
  const putPolicy = async (requireHandoverPhoto: boolean) =>
    request.patch('/api/settings', {
      headers,
      data: { name: workspace.name, city: workspace.city, requireHandoverPhoto },
    });
  expect((await putPolicy(true)).ok()).toBe(true);
  try {
    await page.goto(devicePath(item));
    const drawer = page.getByRole('dialog');
    const status = drawer.getByLabel('Holat', { exact: true });
    await status.selectOption('returned');
    await drawer.getByRole('button', { name: 'O‘zgarishlarni saqlash' }).click();
    await expect(drawer.getByRole('alert')).toContainText(
      'Topshirish uchun tasdiqlovchi rasm kerak.',
    );
    // Another member fixed the record while this pane was open.
    const newer = await request.patch(`/api/equipment/${item.id}`, {
      headers,
      data: { version: item.version, status: 'ready' },
    });
    expect(newer.ok()).toBe(true);
    await status.selectOption('unrepaired');
    await drawer.getByRole('button', { name: 'O‘zgarishlarni saqlash' }).click();
    await expect(drawer.getByRole('alert')).toContainText(
      'Ma’lumot boshqa xodim tomonidan yangilandi',
    );
    await drawer.getByRole('button', { name: 'Yangilangan ma’lumotni yuklash' }).click();
    await expect(status).toHaveValue('ready');
    await status.selectOption('returned');
    await drawer.locator('input[type=file]').setInputFiles('topics/public/demo/monitor.webp');
    await drawer.getByRole('button', { name: 'O‘zgarishlarni saqlash' }).click();
    await expect(drawer.getByRole('status')).toContainText('O‘zgarishlar saqlandi');
    expect(await (await request.get(`/api/equipment/${item.id}`)).json()).toMatchObject({
      status: 'returned',
      receipts: [expect.objectContaining({ url: expect.stringMatching(/^\/api\/images\//) })],
    });
  } finally {
    await putPolicy(workspace.requireHandoverPhoto);
  }
});

test('loads older devices chronologically and remembers the searched thread and scroll on Back/Forward', async ({
  page,
  request,
}) => {
  const items: Equipment[] = [];
  for (let index = 0; index < 18; index++) items.push(await receive(request, 'pop-tumani'));
  const item = items[0];
  const url = `/topics/?district=pop-tumani&organization=${item.organizationId}`;
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(url);
  const cards = page.locator('.message-card');
  await expect(cards).toHaveCount(16);
  await page.getByRole('button', { name: 'Qidirish', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Qurilma yoki buyurtma raqami' });
  const filtered = page.waitForResponse((res) => {
    const { pathname, searchParams } = new URL(res.url());
    return pathname === '/api/topics/messages' && searchParams.get('q') === 'аппарати';
  });
  await search.fill('аппарати');
  expect((await filtered).ok()).toBe(true);
  await expect(cards).toHaveCount(16);
  await page.getByRole('button', { name: 'Avvalgi buyurtmalar' }).click();
  await expect(cards.locator('.order-id')).toHaveText(
    items.map(({ orderNumber }) => `#${orderNumber}`),
  );
  const selection = cards.nth(4);
  await selection.scrollIntoViewIfNeeded();
  const scroller = page.locator('.messages-scroll');
  const oldScroll = await scroller.evaluate((el) => el.scrollTop);
  await selection.click();
  await expect(page.getByRole('dialog').getByText('QA-UTT-871A')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(search).toHaveValue('аппарати');
  await page.goBack();
  await expect(page).toHaveURL(base + '/topics/?district=pop-tumani');
  await page.goForward();
  await expect(cards).toHaveCount(items.length);
  await expect(search).toHaveValue('аппарати');
  await expect
    .poll(() => scroller.evaluate((el, expected) => Math.abs(el.scrollTop - expected), oldScroll))
    .toBeLessThan(6);
});

test('closes a cached private view after logout on another tab', async ({
  page,
  context,
  request,
}) => {
  expect(
    (
      await context.request.post('/api/auth/login', {
        headers,
        data: { phone: '+998907654321', password: 'XoltDemo2026!' },
      })
    ).ok(),
  ).toBe(true);
  const item = await receive(request, 'chortoq-tumani');
  const deep = devicePath(item);
  await page.goto(deep);
  await expect(page.getByText('QA Tibbiyot Muhandisi', { exact: true })).toBeVisible();
  const sibling = await context.newPage();
  try {
    await sibling.goto('/topics/');
    await sibling.getByRole('button', { name: 'Seansdan chiqish' }).click();
    await expect(sibling).toHaveURL(/\/login\?/);
    await expect(page).toHaveURL(base + '/login?next=' + encodeURIComponent(deep));
    await expect(page.getByText('QA Tibbiyot Muhandisi', { exact: true })).toHaveCount(0);
    expect((await context.request.get('/api/topics')).status()).toBe(403);
  } finally {
    await sibling.close();
  }
});

test('desktop organization switches keep the district as the parent history entry', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto('/topics/');
  await page.getByRole('button', { name: 'Namangan shahri', exact: true }).click();
  const organizations = page.getByRole('complementary').locator('button.organization-row');
  await expect(organizations).toHaveCount(2);
  await organizations.first().click();
  const firstUrl = page.url();
  await expect(page.locator('.message-card').first()).toBeVisible();
  await organizations.last().click();
  await expect(page).not.toHaveURL(firstUrl);
  await page.goBack();
  await expect(page).toHaveURL(base + '/topics/?district=namangan-shahri');
  await expect(organizations.first()).toBeVisible();
  await withinViewport(page);
});
