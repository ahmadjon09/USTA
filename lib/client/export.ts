import type { EquipmentStatus, ExportPage, ExportPeriod, Locale } from '@/lib/types';
import { api } from './api';
import { optimizeImage } from './images';
import { translate } from '@/lib/i18n';
import {
  DEFAULT_PREFERENCES,
  excelDateFormat,
  type DisplayPreferences,
} from '@/lib/display-preferences';
/** Filters chosen in the export dialog. `all` keeps the full history. */
export interface ExportOptions {
  withImages: boolean;
  status?: EquipmentStatus | 'all';
  range?: ExportPeriod;
  /** `YYYY-MM-DD`, only meaningful with `range: 'custom'`. */
  from?: string;
  to?: string;
}

// This module and ExcelJS are loaded only after the user requests an export.
export async function exportEquipment(
  options: ExportOptions,
  locale: Locale,
  onProgress: (count: number) => void,
  preferences: DisplayPreferences = DEFAULT_PREFERENCES,
) {
  const { withImages, status = 'all', range = 'all', from, to } = options;
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Ustaxona';
  workbook.created = new Date();
  const t = (key: string) => translate(locale, key);
  // Generous geometry - wide columns, tall rows and centered content keep
  // text off the cell borders (the old sheet felt cramped). Photo cells get
  // a fixed pixel box so embedded images can be fitted and centered:
  // ExcelJS column width 29 ≈ 29*7+5 = 208px; row height is set in points
  // (128px ≈ 96pt).
  const PHOTO_COL_PX = 208,
    PHOTO_ROW_PX = 128;
  const sheet = workbook.addWorksheet(t('equipment'), {
    views: [{ state: 'frozen', ySplit: 1 }],
    properties: {
      defaultRowHeight:
        preferences.textSize === 'large' ? 30 : preferences.density === 'compact' ? 23 : 26,
    },
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9, // A4
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  const columns = [
    ['order', 14],
    ['shortId', 16],
    ['equipmentName', 34],
    ['serialNumber', 25],
    ['ownerName', 28],
    ['phone', 24],
    ['organization', 30],
    ['status', 24],
    ['issue', 52],
    ['acceptedDate', 24],
    ['breakdownDate', 24],
    ['devicePhoto', 38],
    ['handoverPhoto', 38],
    ['repairedDate', 24],
    ['unrepairedDate', 24],
    ['returnedDate', 24],
    ['acceptedBy', 27],
    ['publicPage', 50],
    ['accessories', 34],
  ] as const;
  sheet.columns = columns.map(([key, width]) => ({ header: t(key), key, width }));
  if (withImages) {
    // 1-based 12/13 = device and handover photo. Column width 29 ≈ 208 px,
    // which is the box the pictures are fitted and centered into below.
    sheet.getColumn(12).width = 29;
    sheet.getColumn(13).width = 29;
    for (const index of [12, 13])
      sheet.getColumn(index).alignment = { horizontal: 'center', vertical: 'middle' };
  }
  const thin: { style: 'thin'; color: { argb: string } } = {
    style: 'thin',
    color: { argb: 'FFD9DFCE' },
  };
  const cellBorder = { top: thin, left: thin, bottom: thin, right: thin };
  sheet.getRow(1).height = 34;
  sheet.getRow(1).eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2B3B30' } };
    cell.font = { color: { argb: 'FFFFFFFF' }, bold: true, size: 10 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = cellBorder;
  });
  // The filter spans every column, so it grows with the column list above.
  sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + columns.length)}1` };
  let cursor: string | null = null,
    snapshot: string | undefined,
    count = 0,
    imageFailures = 0;
  do {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (snapshot) params.set('snapshot', snapshot);
    // The server resolves this period into the same half-open intake window
    // for every page, so a multi-page report cannot mix slices.
    params.set('status', status);
    params.set('range', range);
    if (range === 'custom') {
      if (from) params.set('from', from);
      if (to) params.set('to', to);
    }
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
        // Photo columns stay empty: the upload id / proxy URL must never appear
        // in the sheet, only the centered picture itself.
        '',
        '',
        e.repairedAt ? new Date(new Date(e.repairedAt).getTime() + 5 * 3600000) : '',
        // Only one of the two outcome columns carries a date per device: the
        // other stays empty, so a report never claims a device was both fixed
        // and unfixable.
        e.unrepairedAt ? new Date(new Date(e.unrepairedAt).getTime() + 5 * 3600000) : '',
        e.returnedAt ? new Date(new Date(e.returnedAt).getTime() + 5 * 3600000) : '',
        e.createdByName,
        window.location.origin + '/q/' + e.publicToken,
        (e.accessories ?? []).join(', '),
      ]);
      row.font = {
        name: preferences.fontFamily === 'serif' ? 'Georgia' : 'Arial',
        bold: preferences.textWeight === 'medium',
        size: preferences.textSize === 'large' ? 12 : preferences.textSize === 'small' ? 9 : 10,
        color: { argb: 'FF364631' },
      };
      row.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      row.getCell(10).numFmt = excelDateFormat(preferences, true);
      row.getCell(11).numFmt = excelDateFormat(preferences, true);
      row.getCell(6).numFmt = '@';
      row.getCell(14).numFmt = excelDateFormat(preferences, true);
      row.getCell(15).numFmt = excelDateFormat(preferences, true);
      row.getCell(16).numFmt = excelDateFormat(preferences, true);
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = cellBorder;
        if (count % 2 === 0)
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F8EF' } };
      });
      if (withImages) {
        // Zero-based column indexes for ExcelJS anchors: 11 → 12th column
        // (device photo), 12 → 13th column (handover photo).
        const photos: [string | null, number][] = [
          [e.photoId, 11],
          [e.receiptId, 12],
        ];
        if (photos.some(([id]) => !!id)) row.height = PHOTO_ROW_PX * 0.75; // px → pt
        for (const [id, col] of photos) {
          if (!id) continue;
          try {
            const response = await fetch('/api/images/' + id, {
              credentials: 'same-origin',
              cache: 'no-store',
              signal: AbortSignal.timeout(12000),
            });
            if (!response.ok) throw new Error('Image unavailable');
            const blob = await optimizeImage(await response.blob(), 320, 0.72);
            // Fit inside the photo cell preserving aspect ratio (the old
            // fixed 132×98 box stretched every image), then center it:
            // fractional anchors are relative to the cell, so half of the
            // leftover space becomes the offset on each axis.
            const bitmap = await createImageBitmap(blob);
            const scale = Math.min(
              (PHOTO_COL_PX - 12) / bitmap.width,
              (PHOTO_ROW_PX - 12) / bitmap.height,
              1,
            );
            const width = Math.max(1, Math.round(bitmap.width * scale)),
              height = Math.max(1, Math.round(bitmap.height * scale));
            bitmap.close();
            const bytes = await blob.arrayBuffer();
            const image = workbook.addImage({ buffer: bytes as never, extension: 'jpeg' });
            sheet.addImage(image, {
              tl: {
                col: col + (PHOTO_COL_PX - width) / 2 / PHOTO_COL_PX,
                row: row.number - 1 + (PHOTO_ROW_PX - height) / 2 / PHOTO_ROW_PX,
              },
              ext: { width, height },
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
  // Nothing matched the selected status/date filters: keep the dialog open so
  // the technician can adjust them instead of downloading an empty workbook.
  if (count === 0) return { count, imageFailures, downloaded: false };
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  const suffix = [status === 'all' ? 'all' : status, range === 'all' ? 'history' : range].join('-');
  a.href = url;
  a.download = `ustaxona-${new Date().toISOString().slice(0, 10)}-${suffix}${withImages ? '-images' : ''}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return { count, imageFailures, downloaded: true };
}
