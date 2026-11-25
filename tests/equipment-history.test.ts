import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SWRConfig } from 'swr';
import { describe, expect, it } from 'vitest';
import { EquipmentDetails } from '@/components/equipment-details';
import { Providers } from '@/components/providers';
import { translate } from '@/lib/i18n';
import type { Equipment, Locale, Workspace } from '@/lib/types';
import { formatDuration } from '@/lib/utils';

const workspace: Workspace = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Ustaxona servis markazi',
  city: 'Toshkent',
  requireHandoverPhoto: false,
  voiceAssistantEnabled: false,
  logoId: null,
  logoUrl: null,
  dataVersion: 1,
};

function makeEquipment(overrides: Partial<Equipment> = {}): Equipment {
  return {
    id: 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee',
    shortId: 'UXA345',
    publicToken: 'a'.repeat(32),
    orderNumber: '000033',
    name: 'Samsung Galaxy A54',
    serialNumber: 'R5820261403',
    ownerName: 'Shahnoza Olimova',
    phone: '+998901234567',
    organizationId: null,
    organizationName: 'Texnomart',
    accessories: [],
    issue: 'Quvvatlash porti ishlamayapti.',
    status: 'repairing',
    kind: 'phone',
    photoId: null,
    photoUrl: null,
    receiptId: null,
    receiptUrl: null,
    photos: [],
    receipts: [],
    breakdownAt: '2026-10-20T07:00:00.000Z',
    createdAt: '2026-10-21T08:00:00.000Z',
    updatedAt: '2026-10-21T08:00:00.000Z',
    repairedAt: null,
    unrepairedAt: null,
    returnedAt: null,
    version: 1,
    createdById: '11111111-1111-4111-8111-111111111111',
    createdByName: 'Azizbek Karimov',
    createdByPhone: '+998901112233',
    createdByAvatarUrl: null,
    repairNote: '',
    logs: [],
    ...overrides,
  };
}

function renderDetails(
  record: Equipment,
  tab: 'information' | 'history' = 'history',
  locale: Locale = 'latn',
) {
  const details = createElement(EquipmentDetails, {
    id: record.id,
    workspace,
    initialTab: tab,
    onEdit: () => {},
    onUpdated: () => {},
    onDeleted: () => {},
  });
  const swr = createElement(SWRConfig, {
    value: {
      provider: () => new Map(),
      fallback: { ['/api/equipment/' + record.id]: record },
    },
    children: details,
  });
  return renderToStaticMarkup(createElement(Providers, { initialLocale: locale, children: swr }));
}

describe('equipment history timeline and duration formatting', () => {
  it('formats durations across minutes, hours, days and locales', () => {
    const tLatn = (key: string) => translate('latn', key);
    const tCyrl = (key: string) => translate('cyrl', key);

    expect(formatDuration('2026-10-21T08:00:00.000Z', '2026-10-21T08:00:25.000Z', tLatn)).toBe(
      '1 daqiqadan kam',
    );
    expect(formatDuration('2026-10-21T08:00:00.000Z', '2026-10-21T08:45:00.000Z', tLatn)).toBe(
      '45 daq.',
    );
    expect(formatDuration('2026-10-21T08:00:00.000Z', '2026-10-21T12:00:00.000Z', tLatn)).toBe(
      '4 soat',
    );
    expect(formatDuration('2026-10-21T08:00:00.000Z', '2026-10-21T12:25:00.000Z', tLatn)).toBe(
      '4 soat 25 daq.',
    );
    expect(formatDuration('2026-10-21T08:00:00.000Z', '2026-10-23T13:00:00.000Z', tLatn)).toBe(
      '2 kun 5 soat',
    );
    expect(formatDuration('2026-10-21T08:00:00.000Z', '2026-10-23T13:00:00.000Z', tCyrl)).toBe(
      '2 кун 5 соат',
    );
    expect(formatDuration('2026-10-21T08:00:00.000Z', null, tLatn)).toBeNull();
    expect(formatDuration('invalid', '2026-10-21T08:00:00.000Z', tLatn)).toBeNull();
  });

  it('shows full repair milestones for a repaired (ready) device even when 24h logs were purged', () => {
    const readyRecord = makeEquipment({
      status: 'ready',
      repairedAt: '2026-10-21T12:30:00.000Z',
      updatedAt: '2026-10-21T12:30:00.000Z',
      repairNote: 'Ekran moduli almashtirildi, korpus tozalandi.',
      logs: [],
    });

    const html = renderDetails(readyRecord, 'history');
    expect(html).toContain('history-summary-card is-ready');
    expect(html).toContain('3/4 bosqich');
    expect(html).toContain('Ta’mirlash yakunlandi');
    expect(html).toContain('4 soat 30 daq.');
    expect(html).toContain('Quvvatlash porti ishlamayapti.');
    expect(html).toContain('Azizbek Karimov');
    expect(html).toContain('Ekran moduli almashtirildi, korpus tozalandi.');
    expect(html).toContain('Topshirish kutilmoqda');
    expect(html).toContain('Topshirishga tayyor');
    expect(html).not.toContain('equipment-recent-logs');
  });

  it('shows complete handover milestones, durations and photos for a returned device with empty logs', () => {
    const returnedRecord = makeEquipment({
      status: 'returned',
      repairedAt: '2026-10-21T12:00:00.000Z',
      returnedAt: '2026-10-22T10:00:00.000Z',
      updatedAt: '2026-10-22T10:00:00.000Z',
      repairNote: 'Batareya yangilandi va quvvat porti tozalandi.',
      photos: [{ id: 'photo-1', url: '/api/images/photo-1' }],
      receipts: [
        { id: 'receipt-1', url: '/api/images/receipt-1' },
        { id: 'receipt-2', url: '/api/images/receipt-2' },
      ],
      logs: [],
    });

    const html = renderDetails(returnedRecord, 'history');
    expect(html).toContain('history-summary-card is-returned');
    expect(html).toContain('Qurilma egasiga topshirildi');
    expect(html).toContain('4/4 bosqich');
    expect(html).toContain('4 soat');
    expect(html).toContain('1 kun 2 soat');
    expect(html).toContain('Batareya yangilandi va quvvat porti tozalandi.');
    expect(html).toContain('Shahnoza Olimova · +998 90 123 45 67');
    expect(html).toContain('/api/images/photo-1');
    expect(html).toContain('/api/images/receipt-1');
    expect(html).toContain('/api/images/receipt-2');
    expect(html).toContain('Topshirish tasdig‘i');
  });

  it('includes 24-hour audit logs alongside lifecycle stages when recent logs exist', () => {
    const recordWithLogs = makeEquipment({
      status: 'returned',
      repairedAt: '2026-10-30T02:00:00.000Z',
      returnedAt: '2026-10-30T04:00:00.000Z',
      repairNote: 'Plata tozalandi.',
      logs: [
        {
          id: 'log-2',
          equipmentId: 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee',
          equipmentName: 'Samsung Galaxy A54',
          orderNumber: '000033',
          actorName: 'Madina Tursunova',
          actorAvatarUrl: null,
          action: 'status_changed',
          fromStatus: 'ready',
          toStatus: 'returned',
          createdAt: '2026-10-30T04:00:00.000Z',
          changes: { after: { status: 'returned' } },
        },
        {
          id: 'log-1',
          equipmentId: 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee',
          equipmentName: 'Samsung Galaxy A54',
          orderNumber: '000033',
          actorName: 'Javohir Rasulov',
          actorAvatarUrl: null,
          action: 'status_changed',
          fromStatus: 'repairing',
          toStatus: 'ready',
          createdAt: '2026-10-30T02:00:00.000Z',
          changes: { repairNote: { from: '', to: 'Plata tozalandi.' } },
        },
      ],
    });

    const html = renderDetails(recordWithLogs, 'history');
    expect(html).toContain('equipment-recent-logs');
    expect(html).toContain('So‘nggi harakatlar (24 soat)');
    expect(html).toContain('Javohir Rasulov');
    expect(html).toContain('Madina Tursunova');
    expect(html).toContain('Plata tozalandi.');
  });

  it('shows the "Tuzatilmadi" outcome with its reason, date and waiting handover', () => {
    const unrepairedRecord = makeEquipment({
      status: 'unrepaired',
      unrepairedAt: '2026-10-21T12:30:00.000Z',
      updatedAt: '2026-10-21T12:30:00.000Z',
      repairNote: 'Plata kuygan, ehtiyot qism topilmadi.',
      logs: [
        {
          id: 'log-unrepaired',
          equipmentId: 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee',
          equipmentName: 'Samsung Galaxy A54',
          orderNumber: '000033',
          actorName: 'Javohir Rasulov',
          actorAvatarUrl: null,
          action: 'status_changed',
          fromStatus: 'repairing',
          toStatus: 'unrepaired',
          createdAt: '2026-10-21T12:30:00.000Z',
          changes: { after: { status: 'unrepaired' } },
        },
      ],
    });

    const html = renderDetails(unrepairedRecord, 'history');
    expect(html).toContain('history-summary-card is-unrepaired');
    expect(html).toContain('Qurilma ta’mirlanmadi');
    expect(html).toContain('3/4 bosqich');
    expect(html).toContain('Ta’mirlash yakunlandi: tuzatilmadi');
    expect(html).toContain('Javohir Rasulov');
    expect(html).toContain('Ta’mir imkonsizligini qayd etgan xodim');
    // The reason is written in the same note field, labelled as a reason.
    expect(html).toContain('Ta’mirlanmaganining sababi:');
    expect(html).toContain('Plata kuygan, ehtiyot qism topilmadi.');
    // Diagnosis time, not repair time, and no false "fixed" milestone.
    expect(html).toContain('Tekshiruv muddati');
    expect(html).toContain('4 soat 30 daq.');
    expect(html).not.toContain('Tuzatilgan sana');
    expect(html).toContain('Ta’mirlanmagan qurilma egasini kutmoqda');

    const infoHtml = renderDetails(unrepairedRecord, 'information');
    expect(infoHtml).toContain('Ta’mir imkonsiz deb topilgan sana');
    expect(infoHtml).toContain('21.10.2026, 17:30');
    expect(infoHtml).toContain('status-unrepaired');
    // The editor offers the third option with the reason field, and it is the
    // one that is checked for this record.
    expect(infoHtml).toContain('Tuzatilmadi');
    expect(infoHtml).toContain('check-option is-unrepaired checked');
    expect(infoHtml).toContain('Ta’mirlanmaganining sababi');
    expect(infoHtml).not.toContain('check-option checked');
  });

  it('keeps the unrepaired outcome visible after the device is handed back', () => {
    const handedBack = makeEquipment({
      status: 'returned',
      unrepairedAt: '2026-10-21T12:00:00.000Z',
      returnedAt: '2026-10-22T10:00:00.000Z',
      repairNote: 'Ta’mirlab bo‘lmadi, egasiga qaytarildi.',
      logs: [],
    });

    const html = renderDetails(handedBack, 'history');
    expect(html).toContain('history-summary-card is-returned');
    expect(html).toContain('4/4 bosqich');
    expect(html).toContain('Qurilma ta’mirlanmadi va egasiga qaytarildi.');
    expect(html).not.toContain('muvaffaqiyatli qaytarildi');
    // The stage-three milestone keeps the negative outcome and its own date.
    expect(html).toContain('history-stage is-unrepaired');
    expect(html).toContain('Ta’mirlash yakunlandi: tuzatilmadi');
    expect(html).toContain('Tekshiruv muddati');
    expect(html).not.toContain('Tuzatildi');

    const infoHtml = renderDetails(handedBack, 'information');
    // Still no repaired date anywhere: the device was never fixed.
    expect(infoHtml).not.toContain('Tuzatilgan sana');
    expect(infoHtml).toContain('Ta’mir imkonsiz deb topilgan sana');
    expect(infoHtml).toContain('21.10.2026, 17:00');
  });

  it('renders Cyrillic history labels and shows repaired/returned dates on the information tab', () => {
    const returnedRecord = makeEquipment({
      status: 'returned',
      repairedAt: '2026-10-21T12:00:00.000Z',
      returnedAt: '2026-10-22T10:00:00.000Z',
      repairNote: 'Korpus almashtirildi.',
      logs: [],
    });

    const cyrlHistory = renderDetails(returnedRecord, 'history', 'cyrl');
    expect(cyrlHistory).toContain('Қурилма эгасига топширилди');
    expect(cyrlHistory).toContain('Жараён босқичлари');
    expect(cyrlHistory).toContain('Таъмир изоҳи');

    const cyrlUnrepaired = renderDetails(
      makeEquipment({
        status: 'unrepaired',
        unrepairedAt: '2026-10-21T12:00:00.000Z',
        updatedAt: '2026-10-21T12:00:00.000Z',
      }),
      'history',
      'cyrl',
    );
    expect(cyrlUnrepaired).toContain('Қурилма таъмирланмади');
    expect(cyrlUnrepaired).toContain('Тузатилмади');

    const infoHtml = renderDetails(returnedRecord, 'information', 'latn');
    expect(infoHtml).toContain('Tuzatilgan sana');
    expect(infoHtml).toContain('Topshirilgan sana');
    expect(infoHtml).toContain('21.10.2026, 17:00');
    expect(infoHtml).toContain('22.10.2026, 15:00');
  });
});
