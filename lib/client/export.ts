import type { Equipment, ExportPage, Locale } from '@/lib/types';
import { api } from './api';
import { optimizeImage } from './images';
import { translate } from '@/lib/i18n';
import {
  DEFAULT_PREFERENCES,
  excelDateFormat,
  type DisplayPreferences,
} from '@/lib/display-preferences';
// This module and ExcelJS are loaded only after the user requests an export.
export async function exportEquipment(
  withImages: boolean,
  locale: Locale,
  onProgress: (count: number) => void,
  preferences: DisplayPreferences = DEFAULT_PREFERENCES,
) {
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Xolt';
  workbook.created = new Date();
  const t = (key: string) => translate(locale, key);
  const sheet = workbook.addWorksheet(t('equipment'), {
    views: [{ state: 'frozen', ySplit: 1 }],
    properties: {
      defaultRowHeight:
        preferences.textSize === 'large' ? 27 : preferences.density === 'compact' ? 20 : 23,
    },
  });
  const columns = [
    ['order', 13],
    ['shortId', 15],
    ['equipmentName', 27],
    ['serialNumber', 22],
    ['ownerName', 24],
    ['phone', 23],
    ['organization', 25],
    ['status', 22],
    ['issue', 42],
    ['acceptedDate', 23],
    ['breakdownDate', 23],
    ['devicePhoto', 35],
    ['handoverPhoto', 35],
    ['repairedDate', 23],
    ['returnedDate', 23],
    ['acceptedBy', 24],
    ['publicPage', 45],
  ] as const;
  sheet.columns = columns.map(([key, width]) => ({ header: t(key), key, width }));
  if (withImages) {
    sheet.getColumn(12).width = 24;
    sheet.getColumn(13).width = 24;
  }
  sheet.getRow(1).height = 31;
  sheet.getRow(1).eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2B3B30' } };
    cell.font = { color: { argb: 'FFFFFFFF' }, bold: true, size: 10 };
    cell.alignment = { vertical: 'middle' };
  });
  sheet.autoFilter = { from: 'A1', to: 'Q1' };
  let cursor: string | null = null,
    snapshot: string | undefined,
    count = 0,
    imageFailures = 0;
  do {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (snapshot) params.set('snapshot', snapshot);
    const page: ExportPage = await api('/api/export?' + params);
    snapshot = page.snapshot;
    for (const e of page.items) {
      // ExcelJS writes these as string cells, never formula objects. Customer input
      // is not evaluated, including phone numbers beginning with '+'.
      const row = sheet.addRow([
        e.orderNumber,
        e.shortId,
        e.name,
        e.serialNumber,
        e.ownerName,
        e.phone,
        e.organizationName,
        t(e.status),
        e.issue,
        new Date(new Date(e.createdAt).getTime() + 5 * 3600000),
        new Date(new Date(e.breakdownAt).getTime() + 5 * 3600000),
        e.photoUrl ?? '',
        e.receiptUrl ?? '',
        e.repairedAt ? new Date(new Date(e.repairedAt).getTime() + 5 * 3600000) : '',
        e.returnedAt ? new Date(new Date(e.returnedAt).getTime() + 5 * 3600000) : '',
        e.createdByName,
        window.location.origin + '/q/' + e.publicToken,
      ]);
      row.font = {
        name: preferences.fontFamily === 'serif' ? 'Georgia' : 'Arial',
        bold: preferences.textWeight === 'medium',
        size: preferences.textSize === 'large' ? 12 : preferences.textSize === 'small' ? 9 : 10,
        color: { argb: 'FF364631' },
      };
      row.alignment = { vertical: 'middle', wrapText: true };
      row.getCell(10).numFmt = excelDateFormat(preferences, true);
      row.getCell(11).numFmt = excelDateFormat(preferences, true);
      row.getCell(6).numFmt = '@';
      row.getCell(14).numFmt = excelDateFormat(preferences, true);
      row.getCell(15).numFmt = excelDateFormat(preferences, true);
      if (count % 2 === 0)
        row.eachCell((cell) => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F8EF' } };
        });
      if (withImages) {
        const photos: [string | null, number][] = [
          [e.photoId, 11],
          [e.receiptId, 12],
        ];
        if (photos.some(([id]) => !!id)) row.height = 82;
        for (const [id, col] of photos) {
          if (!id) continue;
          try {
            const response = await fetch('/api/images/' + id, {
              credentials: 'same-origin',
              cache: 'no-store',
              signal: AbortSignal.timeout(12000),
            });
            if (!response.ok) throw new Error('Image unavailable');
            const blob = await optimizeImage(await response.blob(), 180, 0.65);
            const bytes = await blob.arrayBuffer();
            const image = workbook.addImage({ buffer: bytes as never, extension: 'jpeg' });
            sheet.addImage(image, {
              tl: { col: col + 0.08, row: row.number - 1 + 0.06 },
              ext: { width: 132, height: 98 },
              editAs: 'oneCell',
            });
          } catch {
            imageFailures++;
          }
        }
      }
      count++;
      if (count % 10 === 0) onProgress(count);
    }
    onProgress(count);
    cursor = page.nextCursor;
  } while (cursor);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = `xolt-${new Date().toISOString().slice(0, 10)}${withImages ? '-images' : ''}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return { count, imageFailures };
}
