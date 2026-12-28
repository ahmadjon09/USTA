import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';

const origin = { Origin: 'http://localhost:3000' };
let backup: string;

test.beforeAll(async ({ request }) => {
  await request.get('/');
  backup = await readFile('.data/demo.json', 'utf8');
});
test.afterAll(async () => {
  if (backup) await writeFile('.data/demo.json', backup);
});

test('uploads multiple intake and handover photos, views them without a file chooser, and deletes the device', async ({
  page,
  request,
}) => {
  const image = await readFile('public/icons/icon-192.png');
  await page.goto('/?modal=add');
  const dialog = page.getByRole('dialog');
  const files = [
    { name: 'first.png', mimeType: 'image/png', buffer: image },
    { name: 'second.png', mimeType: 'image/png', buffer: image },
  ];
  await dialog.locator('.upload-field input[type=file]').setInputFiles(files);
  await expect(dialog.locator('.upload-preview')).toHaveCount(2, { timeout: 30000 });

  let fileChooserOpened = false;
  const onFileChooser = () => {
    fileChooserOpened = true;
  };
  page.on('filechooser', onFileChooser);
  await dialog.locator('.upload-preview-view').first().click();
  await expect(page.locator('.image-viewer-overlay')).toBeVisible();
  expect(fileChooserOpened).toBe(false);
  await page.locator('.image-viewer-close').click();
  page.off('filechooser', onFileChooser);

  await dialog.getByPlaceholder('Masalan, Mindray DP-10 UTT apparati').fill('QA multi photo');
  await dialog.getByPlaceholder('Qurilmaning seriya raqami').fill('QA-MULTI-1');
  await dialog.getByPlaceholder('Ism va familiya').fill('QA Multi Owner');
  await dialog.getByPlaceholder('+998 90 123 45 67').fill('+998901110044');
  await dialog.getByRole('button', { name: 'Qabul qilish', exact: true }).click();
  await expect(page).toHaveURL(/modal=equipment/);
  const id = new URL(page.url()).searchParams.get('id');
  let device = await (await request.get('/api/equipment/' + id)).json();
  expect(device.photos).toHaveLength(2);
  await expect(dialog.locator('.detail-additional-photos img')).toHaveCount(1);

  await dialog.getByRole('checkbox', { name: /Egasiga topshirildi/ }).check();
  await dialog.locator('.handover-field input[type=file]').setInputFiles(files);
  await expect(dialog.locator('.handover-field .upload-preview')).toHaveCount(2, {
    timeout: 30000,
  });
  await dialog.locator('.handover-field .upload-preview-view').first().click();
  await expect(page.locator('.image-viewer-overlay')).toBeVisible();
  await page.locator('.image-viewer-close').click();
  await dialog.getByRole('button', { name: 'Holatni saqlash' }).click();
  await expect(dialog.locator('.status-badge').first()).toHaveText('Topshirilgan');
  device = await (await request.get('/api/equipment/' + id)).json();
  expect(device.receipts).toHaveLength(2);

  await dialog.getByRole('button', { name: 'Qurilmani o‘chirish' }).click();
  await dialog.getByRole('button', { name: 'O‘chirish', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await request.get('/api/equipment/' + id)).status()).toBe(404);
});

test('filters devices by intake date and deletes a team member', async ({ page, request }) => {
  const suffix = String(Date.now()).slice(-7);
  const created = await request.post('/api/equipment', {
    headers: origin,
    data: {
      name: 'QA date filter',
      serialNumber: 'QA-DATE-1',
      ownerName: 'QA Date Owner',
      phone: '+998901110055',
      organizationName: '',
      issue: '',
      photoId: null,
    },
  });
  expect(created.status()).toBe(201);
  await page.goto('/?view=equipment');
  await page.getByRole('textbox', { name: 'Qidirish' }).fill('QA date filter');
  await expect(page.getByText('QA date filter').first()).toBeVisible();
  const filters = page.getByRole('button', { name: 'Saralash', exact: true });
  await filters.click();
  await page.getByRole('button', { name: 'Bugun qo‘shilganlar' }).click();
  await expect(page.getByText('QA date filter').first()).toBeVisible();
  await filters.click();
  await page.getByRole('button', { name: 'Kecha qo‘shilganlar' }).click();
  await expect(page.getByText('Hech narsa topilmadi')).toBeVisible();
  await filters.click();
  await page.getByRole('button', { name: 'Shu oy qo‘shilganlar' }).click();
  await expect(page.getByText('QA date filter').first()).toBeVisible();

  const workerName = 'QA Delete Worker';
  const worker = await request.post('/api/workers', {
    headers: origin,
    data: {
      fullName: workerName,
      phone: `+99899${suffix}`,
      password: 'WorkerPassword2026!',
      role: 'worker',
    },
  });
  expect(worker.status()).toBe(201);
  await page.goto('/?view=team');
  const card = page.locator('.team-card').filter({ hasText: workerName });
  await card.getByRole('button', { name: `Xodimni o‘chirish: ${workerName}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'O‘chirish', exact: true }).click();
  await expect(card).toHaveCount(0);
});

test('shows actor avatars in recent activity and notifications', async ({ page, request }) => {
  const me = await (await request.get('/api/me')).json();
  const image = await readFile('public/icons/icon-192.png');
  const uploaded = await request.post('/api/uploads', {
    headers: origin,
    multipart: {
      kind: 'avatar',
      image: { name: 'avatar.png', mimeType: 'image/png', buffer: image },
    },
  });
  const avatar = await uploaded.json();
  expect(
    (
      await request.patch('/api/me', {
        headers: origin,
        data: { fullName: me.fullName, phone: me.phone, avatarId: avatar.id },
      })
    ).status(),
  ).toBe(200);
  await request.post('/api/equipment', {
    headers: origin,
    data: {
      name: 'QA avatar activity',
      serialNumber: 'QA-AVATAR-1',
      ownerName: 'QA Avatar Owner',
      phone: '+998901110066',
      organizationName: '',
      issue: '',
      photoId: null,
    },
  });
  await page.goto('/');
  const activity = page.locator('.bottom-activity-panel .activity-item').first();
  await expect(activity.locator(`img[alt="${me.fullName}"]`)).toBeVisible();
  await page.getByRole('button', { name: 'Bildirishnomalar' }).click();
  const notification = page.getByRole('dialog').locator('.activity-item').first();
  await expect(notification.locator(`img[alt="${me.fullName}"]`)).toBeVisible();
});

test('prints one 58×40 label per page and the single label with service center name, logo and owner name/phone', async ({
  page,
  request,
}) => {
  const image = await readFile('public/icons/icon-192.png');
  await page.addInitScript(() => {
    const state = window as unknown as Window & { printCount: number };
    state.printCount = 0;
    window.print = () => {
      state.printCount++;
    };
    // Old profiles must not affect ordinary browser printing.
    localStorage.setItem('xolt-printer', JSON.stringify({ serviceUuid: 'legacy' }));
  });
  await page.goto('/?view=settings&tab=workspace', { waitUntil: 'networkidle' });
  await page.locator('.settings-panel form input').first().fill('Texno Usta Servis');
  await page.getByTestId('workspace-logo-input').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: image,
  });
  await expect(page.getByTestId('workspace-logo-preview')).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: 'Saqlash', exact: true }).click();
  await expect(page.getByTestId('workspace-label-preview')).toContainText('Texno Usta Servis');

  const created = await request.post('/api/equipment', {
    headers: origin,
    data: {
      name: 'QA Print Label Device',
      serialNumber: 'QA-PRINT-1',
      ownerName: 'QA Label Owner',
      phone: '+998901234567',
      organizationName: '',
      issue: '',
      photoId: null,
    },
  });
  const createdDevice = await created.json();

  await page.goto('/?view=equipment', { waitUntil: 'networkidle' });
  const row = page
    .locator('.equipment-table tbody tr')
    .filter({ hasText: 'QA Print Label Device' });
  await row.locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Yorliqlarni chop etish (58×40 mm)' }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as Window & { printCount: number }).printCount),
    )
    .toBe(1);
  const label = page.locator('#label-print-root .print-label-page .print-label').first();
  await expect(label.locator('header.print-label-head .print-label-brand h2')).toHaveText(
    'Texno Usta Servis',
  );
  await expect(label.locator('header .print-label-brand .print-label-logo')).toHaveCount(1);
  await expect(label.locator('h3')).toHaveText('QA Print Label Device');
  await expect(label.locator('.print-label-owner')).toHaveText('QA Label Owner');
  await expect(label.locator('.print-label-phone')).toHaveText('+998 90 123 45 67');
  await expect(label.locator('dt')).toHaveCount(0);
  await expect(label).not.toContainText('Mijoz');
  await expect(label).not.toContainText('Telefon raqami');
  await expect(label).not.toContainText('Egasining ismi');
  // Exactly one sticker page per device, and by default nothing is rotated.
  await expect(page.locator('#label-print-root .print-label-page')).toHaveCount(1);
  await expect(page.locator('#label-print-root .print-label')).toHaveCount(1);
  await expect(page.locator('body')).toHaveClass(/label-orientation-horizontal/);
  await expect(page.locator('#label-print-root .print-label-page').first()).toHaveAttribute(
    'data-orientation',
    'horizontal',
  );

  await page.goto('/?modal=equipment&id=' + createdDevice.id, { waitUntil: 'networkidle' });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('qr-brand-name')).toHaveText('Texno Usta Servis');
  await expect(dialog.getByTestId('qr-brand-logo')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /bluetooth/i })).toHaveCount(0);
  const downloadReady = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'QR kodni yuklash' }).click();
  expect((await downloadReady).suggestedFilename()).toBe(
    `ustaxona-${createdDevice.orderNumber}-qr.png`,
  );
  await expect(dialog.getByRole('link', { name: 'Mijoz sahifasi' })).toHaveAttribute(
    'href',
    `http://localhost:3000/q/${createdDevice.publicToken}`,
  );
  await dialog.getByRole('button', { name: 'Chop etish', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as Window & { printCount: number }).printCount),
    )
    .toBe(1);
  await expect(page.locator('#thermal-print-root header .print-label-brand h2')).toHaveText(
    'Texno Usta Servis',
  );
  await expect(
    page.locator('#thermal-print-root header .print-label-brand .print-label-logo'),
  ).toHaveCount(1);
  await expect(page.locator('#thermal-print-root h3')).toHaveText('QA Print Label Device');
  await expect(page.locator('#thermal-print-root .print-label-owner')).toHaveText('QA Label Owner');
  await expect(page.locator('#thermal-print-root .print-label-phone')).toHaveText(
    '+998 90 123 45 67',
  );
  await expect(page.locator('#thermal-print-root.print-label-page')).toHaveCount(1);
  await expect(page.locator('#thermal-print-root .print-label')).toHaveCount(1);
});

test('label print settings are hidden from the workspace settings page', async ({ page }) => {
  await page.goto('/?view=settings&tab=workspace', { waitUntil: 'networkidle' });
  // Removed from the settings page on request; nothing of the printer card is
  // rendered, while the rest of the workspace tab still works.
  await expect(page.getByText('Yorliq chop etish sozlamalari')).toHaveCount(0);
  await expect(page.getByTestId('label-orientation')).toHaveCount(0);
  await expect(page.getByTestId('print-setup-hint')).toHaveCount(0);
  await expect(page.getByTestId('print-calibrator')).toHaveCount(0);
  await expect(page.getByTestId('spare-parts-manager')).toBeVisible();
  await expect(page.getByLabel('Markaz nomi')).toBeVisible();
});

test('old printer settings links no longer show Bluetooth while other settings remain usable', async ({
  page,
}) => {
  // Old device-local profiles must not restore the removed page or print action.
  await page.addInitScript(() => {
    localStorage.setItem('xolt-printer', JSON.stringify({ serviceUuid: 'legacy' }));
    localStorage.setItem('ustax-printer', JSON.stringify({ characteristicUuid: 'legacy' }));
  });
  const response = await page.goto('/?view=settings&tab=printer');
  const permissions = response?.headers()['permissions-policy'] ?? '';
  expect(permissions).toContain('camera=(self)');
  expect(permissions).not.toMatch(/bluetooth/i);
  await expect(page.getByRole('tab')).toHaveCount(3);
  await expect(page.getByRole('tab', { name: 'Ko‘rinish', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText(/bluetooth|gatt|esc.?pos/i)).toHaveCount(0);
  await expect(page.getByTestId('date-format')).toBeVisible();
  await page.getByRole('tab', { name: 'Servis markazi', exact: true }).click();
  await expect(page.getByTestId('spare-parts-manager')).toBeVisible();
  await expect(page.getByTestId('label-orientation')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Xavfsizlik', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Parolni o‘zgartirish' })).toBeVisible();
});

test('closes a device as "Tuzatilmadi", filters it, shows it to the customer and hands it over', async ({
  page,
  request,
}) => {
  const created = await request.post('/api/equipment', {
    headers: origin,
    data: {
      name: 'QA unrepaired',
      serialNumber: 'QA-UNREPAIRED-1',
      ownerName: 'QA Unrepaired Owner',
      phone: '+998901110066',
      organizationName: '',
      issue: 'Plata kuygan',
      photoId: null,
    },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();

  // The update drawer offers the second outcome of the repair stage next to
  // "Tuzatildi", with a reason field instead of the repair note.
  await page.goto(`/?modal=equipment&id=${id}`);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: /Tuzatilmadi/ }).check();
  await dialog
    .getByPlaceholder('Masalan: plata kuygan, ehtiyot qism topilmadi…')
    .fill('Ehtiyot qism topilmadi');
  await dialog.getByRole('button', { name: 'Holatni saqlash' }).click();
  await expect(dialog.locator('.status-badge').first()).toHaveText('Tuzatilmadi');
  await expect(dialog.getByRole('checkbox', { name: /Tuzatildi/ })).not.toBeChecked();

  let device = await (await request.get('/api/equipment/' + id)).json();
  expect(device.status).toBe('unrepaired');
  expect(device.unrepairedAt).toBeTruthy();
  // Never a repaired date: the device was not fixed.
  expect(device.repairedAt).toBeNull();
  expect(device.repairNote).toBe('Ehtiyot qism topilmadi');

  // The customer page shows the same outcome through the public projection.
  const pub = await (await request.get('/api/public/' + device.publicToken)).json();
  expect(pub.status).toBe('unrepaired');
  expect(pub.unrepairedAt).toBe(device.unrepairedAt);
  expect(pub.repairedAt).toBeNull();

  // It has its own filter tab and its own count in the summary.
  await page.goto('/?view=equipment');
  const summary = await (await request.get('/api/bootstrap')).json();
  expect(summary.summary.unrepaired).toBeGreaterThan(0);
  await page
    .locator('.status-tabs')
    .getByRole('button', { name: /Tuzatilmadi/ })
    .click();
  await expect(page.getByText('QA unrepaired').first()).toBeVisible();
  await expect(page.getByText('QA date filter')).toHaveCount(0);

  // Handing the device over closes the order but keeps the negative outcome.
  await page.goto(`/?modal=equipment&id=${id}`);
  await dialog.getByRole('checkbox', { name: /Egasiga topshirildi/ }).check();
  await expect(dialog.getByRole('checkbox', { name: /Tuzatilmadi/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Holatni saqlash' }).click();
  await expect(dialog.locator('.status-badge').first()).toHaveText('Topshirilgan');
  device = await (await request.get('/api/equipment/' + id)).json();
  expect(device.status).toBe('returned');
  expect(device.unrepairedAt).toBeTruthy();
  expect(device.repairedAt).toBeNull();
  expect(device.returnedAt).toBeTruthy();

  // The history tab keeps the milestone after the audit log window has passed.
  await dialog.getByRole('button', { name: /Ta’mirlash tarixi/ }).click();
  await expect(dialog.locator('[data-testid="equipment-history"]')).toContainText(
    'Ta’mirlash yakunlandi: tuzatilmadi',
  );
  await expect(dialog.locator('.history-callout.is-unrepaired')).toContainText(
    'Ehtiyot qism topilmadi',
  );
});

test('voice AI is off by default, is admin-toggleable, and is blocked server-side when off', async ({
  page,
  request,
}) => {
  const initial = await (await request.get('/api/bootstrap')).json();
  expect(initial.workspace.voiceAssistantEnabled).toBe(false);

  await page.goto('/?modal=add');
  await expect(page.locator('.voice-assistant')).toHaveCount(0);

  await page.goto('/?view=settings&tab=workspace');
  const toggle = page.getByTestId('voice-assistant-setting');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  const enabledSave = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/settings') && response.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Saqlash', exact: true }).click();
  expect((await enabledSave).ok()).toBe(true);
  expect((await (await request.get('/api/bootstrap')).json()).workspace.voiceAssistantEnabled).toBe(
    true,
  );

  // On-device ASR flow: fake the microphone (oscillator stream) and the ASR
  // Web Worker (window.Worker is replaced before any app code runs, so the
  // real worker bundle never loads). Only transcript TEXT may leave the
  // page — assert the fill request is JSON text, never audio.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const output = audio.createMediaStreamDestination();
      const oscillator = audio.createOscillator();
      oscillator.frequency.value = 200;
      oscillator.connect(output);
      oscillator.start();
      const track = output.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => {
        stop();
        void audio.close();
      };
      return output.stream;
    };
    const RealWorker = window.Worker;
    void RealWorker;
    window.Worker = class FakeAsrWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      private listeners = new Set<(event: MessageEvent) => void>();
      addEventListener(_type: string, listener: (event: MessageEvent) => void) {
        this.listeners.add(listener);
      }
      removeEventListener(_type: string, listener: (event: MessageEvent) => void) {
        this.listeners.delete(listener);
      }
      private emit(data: unknown) {
        const event = { data } as MessageEvent;
        this.onmessage?.(event);
        for (const listener of this.listeners) listener(event);
      }
      postMessage(message: { type: string; id?: number }) {
        if (message.type === 'init') {
          setTimeout(() => this.emit({ type: 'ready' }), 10);
        } else if (message.type === 'transcribe') {
          setTimeout(
            () =>
              this.emit({
                type: 'result',
                id: message.id,
                text: 'Ovozdan UTT apparati, telefon 90 123 45 67',
              }),
            10,
          );
        }
      }
      terminate() {}
    } as unknown as typeof Worker;
  });
  let fillRequests = 0;
  await page.route('**/api/ai/fill', async (route) => {
    fillRequests++;
    expect(route.request().method()).toBe('POST');
    // Text-only contract: JSON transcript, no audio blob anywhere.
    expect(route.request().headers()['content-type']).toMatch(/^application\/json/);
    const body = route.request().postDataJSON() as { transcript?: string };
    expect(body.transcript).toContain('Ovozdan UTT');
    await route.fulfill({
      contentType: 'text/event-stream; charset=utf-8',
      body: [
        'event: fields',
        'data: {"type":"fields","events":[{"field":"name","value":"Ovozdan UTT"}],"needsReview":false,"partial":false}',
        '',
        'event: done',
        'data: {"type":"done","needsReview":false}',
        '',
        '',
      ].join('\n'),
    });
  });
  await page.goto('/?modal=add');
  const assistant = page.locator('.voice-assistant');
  await expect(assistant).toBeVisible();
  await expect(assistant).toContainText('faqat yozuv matni yuboriladi');
  const mic = assistant.getByRole('button', { name: 'Mikrofonni bosib turing' });
  await expect(mic).toBeEnabled();
  // Gesture hints teach once: visible before the first recording...
  await expect(assistant).toContainText('chapga sursangiz bekor qilinadi');
  // A canceled hold must discard the recording and send nothing.
  await mic.focus();
  await page.keyboard.down('Space');
  await expect(mic).toHaveAttribute('data-recording', 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.up('Space');
  await expect(mic).toHaveAttribute('data-recording', 'false');
  expect(fillRequests).toBe(0);
  // ...and never again after that first capture, on this device.
  await expect(assistant).not.toContainText('chapga sursangiz bekor');

  await mic.hover();
  await page.mouse.down();
  await expect(mic).toHaveAttribute('data-recording', 'true');
  // The component intentionally discards sub-300 ms clicks.
  await page.waitForTimeout(450);
  expect(fillRequests).toBeLessThanOrEqual(1);
  await page.mouse.up();
  await expect(page.getByPlaceholder('Masalan, Mindray DP-10 UTT apparati')).toHaveValue(
    'Ovozdan UTT',
  );
  await expect(assistant.getByRole('status')).toContainText('Saqlashdan oldin tekshiring');
  expect(fillRequests).toBeGreaterThanOrEqual(1);

  // Tap-to-lock: a quick tap keeps recording hands-free; tapping again sends.
  await mic.click();
  await expect(mic).toHaveAttribute('data-locked', 'true');
  await expect(assistant.getByRole('button', { name: 'Yuborish' })).toBeVisible();
  await page.waitForTimeout(700); // Let the lock-gesture click suppression lapse.
  await assistant.getByRole('button', { name: 'Yuborish' }).click();
  await expect(page.getByPlaceholder('Masalan, Mindray DP-10 UTT apparati')).toHaveValue(
    'Ovozdan UTT',
  );
  await expect(assistant.getByRole('status')).toContainText('Saqlashdan oldin tekshiring');

  await page.goto('/?view=settings&tab=workspace');
  const enabledToggle = page.getByTestId('voice-assistant-setting');
  await expect(enabledToggle).toHaveAttribute('aria-checked', 'true');
  await enabledToggle.click();
  const disabledSave = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/settings') && response.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Saqlash', exact: true }).click();
  expect((await disabledSave).ok()).toBe(true);
  expect((await (await request.get('/api/bootstrap')).json()).workspace.voiceAssistantEnabled).toBe(
    false,
  );

  const blockedSession = await request.post('/api/ai/fill', {
    headers: origin,
    data: { transcript: 'EKG apparati' },
  });
  expect(blockedSession.status()).toBe(403);
  expect(await blockedSession.json()).toMatchObject({ code: 'VOICE_ASSISTANT_DISABLED' });
  await page.goto('/?modal=add');
  await expect(page.locator('.voice-assistant')).toHaveCount(0);
});
