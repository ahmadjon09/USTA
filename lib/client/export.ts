import type { EquipmentStatus, ExportPage, ExportPeriod, Locale } from '@/lib/types';
import { api } from './api';
import { optimizeImage } from './images';
import { toCyrillic, translate } from '@/lib/i18n';
import {
  DEFAULT_PREFERENCES,
  excelDateFormat,
  type DisplayPreferences,
} from '@/lib/display-preferences';
/** Filters chosen in the export dialog. `all` keeps the full history. */
export interface ExportOptions {
  withImages: boolean;
  withQrCodes: boolean;
  /** Existing startup directory; resolving captions never needs an API call. */
  districtNames: ReadonlyMap<string, string>;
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
  const {
    withImages,
    withQrCodes,
    districtNames,
    status = 'all',
    range = 'all',
    from,
    to,
  } = options;
  const [ExcelJS, qr] = await Promise.all([
    import('exceljs'),
    withQrCodes ? import('qrcode').catch(() => null) : null,
  ]);
  const qrCanvas = qr ? document.createElement('canvas') : null;
  const origin = window.location.origin;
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
    PHOTO_ROW_PX = 128,
    QR_COL_CHARS = 22,
    QR_COL_PX = QR_COL_CHARS * 7 + 5,
    QR_MAX_PX = 132,
    QR_ROW_PX = QR_MAX_PX + 16;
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
    ['district', 27],
    ...(withQrCodes ? ([['exportQrColumn', QR_COL_CHARS]] as const) : []),
  ] as const;
  sheet.columns = columns.map(([key, width]) => ({ header: t(key), key, width }));
  const qrColumn = withQrCodes ? sheet.getColumn('exportQrColumn').number - 1 : -1;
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
  // Excel drawing offsets are in EMUs; 9525 EMUs = 1 pixel at 96 dpi.
  function embedImage(
    id: number,
    row: number,
    col: number,
    width: number,
    height: number,
    boxWidth: number,
    boxHeight: number,
  ) {
    const tl = {
      col,
      row: row - 1,
      nativeCol: col,
      nativeRow: row - 1,
      nativeColOff: Math.round(((boxWidth - width) / 2) * 9525),
      nativeRowOff: Math.round(((boxHeight - height) / 2) * 9525),
    };
    sheet.addImage(id, { tl, ext: { width, height }, editAs: 'oneCell' });
  }
  let cursor: string | null = null,
    snapshot: string | undefined,
    count = 0,
    imageFailures = 0,
    qrFailures = 0;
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
      const link = e.publicToken ? origin + '/q/' + encodeURIComponent(e.publicToken) : '';
      const district = e.organizationDistrictId
        ? districtNames.get(e.organizationDistrictId)
        : undefined;
      const districtLabel = district
        ? locale === 'cyrl'
          ? toCyrillic(district)
          : district
        : t(e.organizationDistrictId ? 'statsUnknownDistrict' : 'statsNoDistrict');
      // Customer input is written as text, never a formula. Only the app's own
      // token URL is written as an actual Excel hyperlink.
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
        link ? { text: link, hyperlink: link } : '',
        (e.accessories ?? []).join(', '),
        districtLabel,
      ]);
      row.font = {
        name: preferences.fontFamily === 'serif' ? 'Georgia' : 'Arial',
        bold: preferences.textWeight === 'medium',
        size: preferences.textSize === 'large' ? 12 : preferences.textSize === 'small' ? 9 : 10,
        color: { argb: 'FF364631' },
      };
      row.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      if (link)
        row.getCell('publicPage').font = {
          ...row.font,
          color: { argb: 'FF254B91' },
          underline: true,
        };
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
      if (withQrCodes && link) {
        try {
          if (!qr || !qrCanvas) throw new Error('QR generation unavailable');
          // A standard four-module quiet zone and lossless PNG keep these
          // scannable. The URL is encoded on a reused canvas, never fetched.
          const base64 = await qr.toDataURL(qrCanvas, link, {
            margin: 4,
            scale: 3,
            errorCorrectionLevel: 'M',
          });
          if (!base64.startsWith('data:image/png;base64,')) throw new Error('QR image unavailable');
          const size = Math.min(QR_MAX_PX, qrCanvas.width);
          const image = workbook.addImage({ base64, extension: 'png' });
          embedImage(image, row.number, qrColumn, size, size, QR_COL_PX, QR_ROW_PX);
          row.height = QR_ROW_PX * 0.75; // CSS px → points
        } catch {
          qrFailures++;
          // The clickable URL is still present if the QR chunk/canvas failed.
        }
      }
      if (withImages) {
        // Zero-based column indexes for ExcelJS anchors: 11 → 12th column
        // (device photo), 12 → 13th column (handover photo).
        const photos: [string | null, number][] = [
          [e.photoId, 11],
          [e.receiptId, 12],
        ];
        const rowPx = row.height ? row.height / 0.75 : PHOTO_ROW_PX;
        if (photos.some(([id]) => !!id)) row.height = rowPx * 0.75;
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
            // fixed 132×98 box stretched every image), then center it.
            const bitmap = await createImageBitmap(blob);
            const scale = Math.min(
              (PHOTO_COL_PX - 12) / bitmap.width,
              (rowPx - 12) / bitmap.height,
              1,
            );
            const width = Math.max(1, Math.round(bitmap.width * scale)),
              height = Math.max(1, Math.round(bitmap.height * scale));
            bitmap.close();
            const bytes = await blob.arrayBuffer();
            const image = workbook.addImage({ buffer: bytes as never, extension: 'jpeg' });
            embedImage(image, row.number, col, width, height, PHOTO_COL_PX, rowPx);
          } catch {
            imageFailures++;
          }
        }
      }
      count++;
      if (count % 10 === 0) {
        onProgress(count);
        // Canvas encoding is CPU work; let the browser paint between batches.
        if (qrCanvas) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
    onProgress(count);
    cursor = page.nextCursor;
  } while (cursor);
  // Nothing matched the selected status/date filters: keep the dialog open so
  // the technician can adjust them instead of downloading an empty workbook.
  if (count === 0) return { count, imageFailures, qrFailures, downloaded: false };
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
  return { count, imageFailures, qrFailures, downloaded: true };
}
