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

async function receive(
  request: APIRequestContext,
  district = 'norin-tumani',
  withPhoto = false,
  overrides: Partial<Pick<Equipment, 'organizationName' | 'name' | 'issue' | 'serialNumber'>> = {},
) {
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
      ...overrides,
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
  const details = page.getByRole('button', {
    name: `${item.name} · Buyurtma #${item.orderNumber}`,
  });
  const card = page.locator('.message-card').filter({ has: details });
  await expect(card).toBeVisible();
  await expect(card.getByRole('img')).toHaveAttribute('src', `/api/images/${item.photoId}`);
  await expect(card).toContainText('Lineer datchikning tasvirida uzilish bor.');
  await expect(card).toContainText('QA-UTT-871A');
  await withinViewport(page);
  const activePane = page.locator('[data-pane="thread"]');
  await expect
    .poll(() =>
      activePane.evaluate((el) => [Math.round(el.getBoundingClientRect().left), el.clientWidth]),
    )
    .toEqual([0, 320]);
  await expect(page.locator('[data-pane="topics"]')).toHaveAttribute('inert', '');
  await expect(page.locator('[data-pane="district"]')).toHaveAttribute('inert', '');
  const thumbnail = card.getByRole('button', { name: `Rasmni ochish: ${item.name}` });
  await thumbnail.click();
  const viewer = page.getByRole('dialog', { name: 'Rasmni ko‘rish' });
  await expect(viewer).toBeVisible();
  await expect(viewer).toHaveCSS('width', '320px');
  const original = viewer.getByRole('img');
  await expect(original).toHaveAttribute('src', `/api/images/${item.photoId}`);
  await expect(viewer.getByRole('button', { name: 'Kattalashtirish' })).toBeEnabled();
  expect(
    await original.evaluate((image: HTMLImageElement) => image.naturalWidth > image.clientWidth),
  ).toBe(true);
  await viewer.getByRole('button', { name: 'Kattalashtirish' }).click();
  await expect(viewer.getByText('140%')).toBeVisible();
  const stage = (await viewer.locator('.viewer-stage').boundingBox())!;
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 2 + 42, stage.y + stage.height / 2);
  await page.mouse.up();
  await expect(original).toHaveAttribute('style', /translate3d\(42px, 0px, 0px\) scale\(1.4\)/);
  await viewer.getByRole('button', { name: 'Ekranga moslash' }).click();
  await expect(viewer.getByText('100%')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(thumbnail).toBeFocused();
  expect(await counts()).toBe(initialUnread);
  await details.click();
  await expect(page).toHaveURL(base + devicePath(item));
  const drawer = page.getByRole('dialog', { name: 'Qurilma ma’lumotlari' });
  await expect(drawer.getByText('QA-UTT-871A')).toBeVisible();
  await expect(drawer.getByText('QA Tibbiyot Muhandisi')).toBeVisible();
  await expect(drawer.getByRole('heading', { name: 'Ta’mirlash tarixi' })).toBeAttached();
  const drawerPhoto = drawer.getByRole('button', { name: `Rasmni ochish: ${item.name}` });
  await drawerPhoto.click();
  await expect(viewer.getByRole('img')).toHaveAttribute('src', `/api/images/${item.photoId}`);
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(drawerPhoto).toBeFocused();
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
  await page.getByRole('button', { name: 'Orqaga', exact: true }).click();
  await expect(organization).toBeVisible();
  await expect(organization.locator('.unread-badge')).toHaveCount(0);
  await page.getByRole('button', { name: 'Orqaga', exact: true }).click();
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
  const item = await receive(request, 'uychi-tumani', true, {
    name: 'QA apparati ' + 'Ta’mirlanganQurilma'.repeat(5),
    serialNumber: 'A'.repeat(80),
  });
  await page.setViewportSize({ width: 320, height: 700 });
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
    const updated = (await (await request.get(`/api/equipment/${item.id}`)).json()) as Equipment;
    expect(updated).toMatchObject({
      status: 'returned',
      receipts: [expect.objectContaining({ url: expect.stringMatching(/^\/api\/images\//) })],
    });
    const receiptInDrawer = drawer.locator('.receipt-list').getByRole('button');
    await receiptInDrawer.click();
    const viewer = page.getByRole('dialog', { name: 'Rasmni ko‘rish' });
    await expect(viewer.getByRole('img')).toHaveAttribute('src', updated.receipts[0].url);
    await viewer.getByRole('button', { name: 'Yopish' }).click();
    await expect(receiptInDrawer).toBeFocused();
    await page.goBack();
    await expect(drawer).toHaveCount(0);
    const card = page.locator('.message-card').filter({ hasText: '#' + item.orderNumber });
    const handover = card.locator('.message-handover');
    await expect(card.locator('.status-returned')).toHaveText('Topshirildi');
    await expect(handover.locator('time')).toHaveAttribute('datetime', updated.returnedAt!);
    await expect(handover.getByRole('img')).toHaveAttribute('src', updated.receipts[0].url);
    await expect(handover.getByRole('img')).toHaveCSS('object-fit', 'contain');
    const inWidth = async () =>
      card.evaluate((el) =>
        [...el.querySelectorAll('.status-pill, .message-handover, img')].every((node) => {
          const { left, right, width } = node.getBoundingClientRect();
          return left >= 0 && right <= innerWidth && width > 0;
        }),
      );
    await expect.poll(inWidth).toBe(true);
    await handover.getByRole('button').click();
    await expect(viewer.getByRole('img')).toHaveAttribute('src', updated.receipts[0].url);
    await withinViewport(page);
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
  await selection.locator('.message-link').click();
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
        data: { phone: '+998901234567', password: 'XoltDemo2026!' },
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
  const selectedDistrict = page.getByRole('button', { name: 'Namangan shahri', exact: true });
  await expect(selectedDistrict).toBeVisible();
  await expect(selectedDistrict).toHaveAttribute('aria-current', 'page');
  await expect(organizations.first()).toHaveAttribute('aria-current', 'page');
  const panes = await page.locator('.topics-app > [data-pane]').evaluateAll((elements) =>
    elements.map((el) => {
      const { left, right, width } = el.getBoundingClientRect();
      return [left, right, width];
    }),
  );
  expect(panes).toHaveLength(3);
  expect(panes[0][1]).toBeCloseTo(panes[1][0]);
  expect(panes[1][1]).toBeCloseTo(panes[2][0]);
  expect(panes[2][2]).toBeGreaterThan(550);
  await expect(page.locator('.sidebar-brand, .rail')).toHaveCount(0);
  await organizations.last().click();
  await expect(organizations.last()).toHaveAttribute('aria-current', 'page');
  await expect(page).not.toHaveURL(firstUrl);
  await page.goBack();
  await expect(page).toHaveURL(base + '/topics/?district=namangan-shahri');
  await expect(organizations.first()).toBeVisible();
  await withinViewport(page);
});

test('marks the whole organization with one click, including searched-out and archived devices', async ({
  page,
  request,
}) => {
  const district = 'mingbuloq-tumani';
  const sibling = await receive(request, district, false, {
    organizationName: 'QA Alohida klinika',
  });
  const records: Equipment[] = [];
  for (let i = 0; i < 19; i++) records.push(await receive(request, district));
  const newest = records.at(-1)!;
  const params = new URLSearchParams({ district, organization: newest.organizationId! });
  const districtRow = page.getByRole('button', { name: 'Mingbuloq tumani', exact: true });
  const group = page.getByRole('button', { name: 'QA Servis muassasasi', exact: true });
  const side = page.getByRole('button', { name: 'QA Alohida klinika', exact: true });
  const start = (await (await request.get('/api/topics')).json()) as TopicsOverview;
  const districtUnread = start.districts.find(({ id }) => id === district)!.unreadCount;
  await page.goto('/topics/?' + params);
  await expect(districtRow.locator('.unread-badge')).toHaveText(String(districtUnread));
  await expect(group.locator('.unread-badge')).toHaveText('19');
  const cards = page.locator('.message-card');
  await expect(cards).toHaveCount(16);
  await page.getByRole('button', { name: 'Avvalgi buyurtmalar' }).click();
  await expect(cards).toHaveCount(19);
  await expect(cards.locator('.unread-dot')).toHaveCount(19);
  await page.getByRole('button', { name: 'Qidirish', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Qurilma yoki buyurtma raqami' });
  await search.fill(newest.orderNumber);
  await expect(cards).toHaveCount(1);
  const readButton = page.getByRole('button', { name: 'Barchasini o‘qish' });
  await page.route(
    '**/api/topics/read',
    (route) => route.fulfill({ status: 503, json: { error: 'Vaqtinchalik xato' } }),
    { times: 1 },
  );
  await readButton.click();
  await expect(page.getByRole('alert')).toHaveText('Vaqtinchalik xato');
  await expect(group.locator('.unread-badge')).toHaveText('19');
  await expect(cards.locator('.unread-dot')).toHaveCount(1);
  const committed = page.waitForResponse(
    (response) => response.url().endsWith('/api/topics/read') && response.ok(),
  );
  await readButton.click();
  expect(await (await committed).json()).toMatchObject({ marked: 19 });
  await expect(group.locator('.unread-badge')).toHaveCount(0);
  await expect(districtRow.locator('.unread-badge')).toHaveText(String(districtUnread - 19));
  await expect(side.locator('.unread-badge')).toHaveText('1');
  await expect(cards.locator('.unread-dot')).toHaveCount(0);
  await search.clear();
  await expect(cards).toHaveCount(19);
  await expect(cards.locator('.unread-dot')).toHaveCount(0);
  await page.goBack();
  await expect(group.locator('.unread-badge')).toHaveCount(0);
  await page.goForward();
  await expect(cards).toHaveCount(19);
  await expect(cards.locator('.unread-dot')).toHaveCount(0);
  const patched = await request.patch('/api/equipment/' + newest.id, {
    headers,
    data: { version: newest.version, repairNote: 'Keyingi yangilanish' },
  });
  expect(patched.ok()).toBe(true);
  await page.getByRole('button', { name: 'Yangilash', exact: true }).click();
  await expect(cards.locator('.unread-dot')).toHaveCount(1);
  await expect(group.locator('.unread-badge')).toHaveText('1');
  expect(
    (
      await (
        await request.get(
          '/api/topics/messages?district=' + district + '&organization=' + sibling.organizationId,
        )
      ).json()
    ).items[0].unread,
  ).toBe(true);
});

test('tracks and searches contracts across a district without exposing them in the main app', async ({
  page,
  request,
}) => {
  const district = 'uychi-tumani';
  const overview: TopicsOverview = await (await request.get('/api/topics')).json();
  const existing = overview.districts.find((area) => area.id === district)?.equipmentCount ?? 0;
  const item = await receive(request, district, false, { serialNumber: 'CONTRACT-QA-71' });
  await receive(request, district, false, { organizationName: 'QA Ikkinchi klinika' });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`/topics/?district=${district}`);
  await page.getByRole('button', { name: 'Tumandagi barcha qurilmalar' }).click();
  const cards = page.locator('.message-card');
  await expect(cards).toHaveCount(Math.min(16, existing + 2));
  await expect(cards.getByText('QA Ikkinchi klinika', { exact: true })).toBeVisible();
  const card = cards.filter({ hasText: '#' + item.orderNumber });
  await card.locator('.message-link').click();
  const drawer = page.getByRole('dialog');
  const checkbox = drawer.getByRole('checkbox', { name: 'Shartnoma berildi' });
  await checkbox.check();
  await drawer.getByRole('textbox', { name: 'Shartnoma izohi' }).fill('Nusxasi klinikaga berildi');
  await drawer.getByRole('button', { name: 'Shartnomani saqlash' }).click();
  await expect(drawer.getByRole('status')).toHaveText('Shartnoma ma’lumotlari saqlandi');
  const issuedAt = await drawer.locator('.contract-date time').getAttribute('datetime');
  expect(issuedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  await page.goBack();
  await expect(card).toHaveClass(/contract-issued/);
  await expect(card.locator('.message-contract time')).toHaveAttribute('datetime', issuedAt!);
  await expect(card).toContainText('Nusxasi klinikaga berildi');
  await page.getByRole('combobox', { name: 'Shartnoma', exact: true }).selectOption('issued');
  await expect(cards).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Qurilma holati' }).selectOption('ready');
  await expect(cards).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Qurilma holati' }).selectOption('repairing');
  await expect(cards).toHaveCount(1);
  await page.getByRole('button', { name: 'Qidirish', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Qurilma yoki buyurtma raqami' });
  await search.fill('not found');
  await expect(page.getByText('Qidiruvga mos natija topilmadi')).toBeVisible();
  await search.fill('CONTRACT-QA-71');
  await expect(card).toBeVisible();
  await card.locator('.message-link').click();
  await expect(checkbox).toBeChecked();
  await expect(drawer.getByRole('textbox', { name: 'Shartnoma izohi' })).toHaveValue(
    'Nusxasi klinikaga berildi',
  );
  const equipment = await (await request.get(`/api/equipment/${item.id}`)).json();
  expect(equipment).not.toHaveProperty('contract');
  expect(equipment.version).toBe(item.version);
});

test('hides the feed link from workers and rejects a worker deep link', async ({
  page,
  context,
  request,
}) => {
  const item = await receive(request, 'norin-tumani');
  const login = await context.request.post('/api/auth/login', {
    headers,
    data: { phone: '+998907654321', password: 'XoltDemo2026!' },
  });
  expect(login.status()).toBe(200);
  expect(await login.json()).toMatchObject({ user: { role: 'worker' } });
  await page.goto('/');
  await expect(page.locator('a[href="/topics/"]')).toHaveCount(0);
  await page.goto(devicePath(item));
  await expect(page).toHaveURL(base + '/');
  await expect(page.locator('.topics-app')).toHaveCount(0);
  const response = await context.request.patch(`/api/topics/devices/${item.id}/contract`, {
    headers,
    data: { issued: true, note: 'Not allowed' },
  });
  expect(response.status()).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'TOPICS_ADMIN_ONLY' });
});
