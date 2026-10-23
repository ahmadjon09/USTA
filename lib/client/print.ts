/**
 * XOLT — PRINT MODULE
 *
 * Browser labels are laid out for one landscape 58 × 40 mm sticker.
 * The content card is capped at 54 × 36 mm, leaving a real 2 mm inset on
 * every edge. Single, batch and calibration prints share this page contract.
 *
 * Keep print.css in sync with these dimensions. Browser CSS cannot override
 * the printer driver's selected stock size; configure the driver to 58 × 40 mm.
 */

import { readLocal } from './storage';

// ─── ESC/POS + Web Bluetooth ────────────────────────────────────────────────

/** BLE GATT values are printer-model-specific; use the UUIDs from the vendor. */
export interface PrinterProfile {
  serviceUuid: string;
  characteristicUuid: string;
  chunkSize?: number;
  qrMode?: 'native' | 'raster';
}

interface GattCharacteristic {
  properties: { writeWithoutResponse?: boolean; write?: boolean };
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
}

interface BluetoothDevice {
  gatt?: {
    connect: () => Promise<{
      getPrimaryService: (
        uuid: string,
      ) => Promise<{ getCharacteristic: (uuid: string) => Promise<GattCharacteristic> }>;
    }>;
    disconnect: () => void;
  };
}

interface BluetoothNavigator {
  requestDevice: (options: {
    filters: { services: string[] }[];
    optionalServices: string[];
  }) => Promise<BluetoothDevice>;
}

const encode = (value: string) => new TextEncoder().encode(value);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Build the ESC/POS QR command sequence (native QR support varies by model). */
export function escPosQr(url: string): Uint8Array {
  const data = encode(url);
  if (!data.length) throw new Error('QR URL bo‘sh bo‘lishi mumkin emas.');
  if (data.length > 2000) throw new Error('QR URL too long');

  // pL/pH contain the stored-data length plus the three command bytes.
  const commandLength = data.length + 3;
  return concat([
    // Select QR model 2.
    new Uint8Array([29, 40, 107, 4, 0, 49, 65, 50, 0]),
    // Module size: 4 printer dots per QR module.
    new Uint8Array([29, 40, 107, 3, 0, 49, 67, 4]),
    // Error correction level M.
    new Uint8Array([29, 40, 107, 3, 0, 49, 69, 49]),
    // Store data.
    new Uint8Array([
      29,
      40,
      107,
      commandLength & 255,
      (commandLength >> 8) & 255,
      49,
      80,
      48,
    ]),
    data,
    // Print the stored QR code.
    new Uint8Array([29, 40, 107, 3, 0, 49, 81, 48]),
  ]);
}

/** Convert a canvas to a monochrome ESC/POS raster image. */
export function escPosRaster(canvas: HTMLCanvasElement): Uint8Array {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable');

  const bytesPerRow = Math.ceil(canvas.width / 8);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const raster = new Uint8Array(bytesPerRow * canvas.height);

  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const pixel = (y * canvas.width + x) * 4;
      const alpha = pixels[pixel + 3];
      const luminance =
        0.2126 * pixels[pixel] + 0.7152 * pixels[pixel + 1] + 0.0722 * pixels[pixel + 2];
      // Treat transparent canvas pixels as white so transparent backgrounds do
      // not turn into a solid black block on thermal paper.
      if (alpha > 0 && luminance < 160) {
        raster[y * bytesPerRow + (x >> 3)] |= 128 >> (x & 7);
      }
    }
  }

  return concat([
    // GS v 0, mode 0, width in bytes, height in dots.
    new Uint8Array([
      29,
      118,
      48,
      0,
      bytesPerRow & 255,
      (bytesPerRow >> 8) & 255,
      canvas.height & 255,
      (canvas.height >> 8) & 255,
    ]),
    raster,
  ]);
}

function asciiPrinterHeader(name?: string): string {
  if (!name) return '';
  const cyrillicMap: Record<string, string> = {
    а: 'a',
    б: 'b',
    в: 'v',
    г: 'g',
    д: 'd',
    е: 'e',
    ё: 'yo',
    ж: 'j',
    з: 'z',
    и: 'i',
    й: 'y',
    к: 'k',
    л: 'l',
    м: 'm',
    н: 'n',
    о: 'o',
    п: 'p',
    р: 'r',
    с: 's',
    т: 't',
    у: 'u',
    ф: 'f',
    х: 'x',
    ц: 'ts',
    ч: 'ch',
    ш: 'sh',
    ъ: "'",
    ь: '',
    э: 'e',
    ю: 'yu',
    я: 'ya',
    ў: "o'",
    қ: 'q',
    ғ: "g'",
    ҳ: 'h',
  };

  const transliterated = name
    .replace(/[‘’ʻʼ`]/g, "'")
    .replace(/[\u0400-\u04ff]/g, (character) => {
      const lower = character.toLowerCase();
      const mapped = cyrillicMap[lower] ?? '';
      return character === lower ? mapped : mapped.toUpperCase();
    });

  return transliterated
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

/**
 * Raw ESC/POS text mode. It intentionally uses compact feeds after the QR so
 * the printer does not advance through unnecessary blank lines. The browser
 * print functions below are the ones that use the full horizontal card layout.
 */
export function buildLabel(
  orderNumber: string,
  shortId: string,
  url: string,
  canvas?: HTMLCanvasElement,
  mode: 'native' | 'raster' = 'native',
  workspaceName?: string,
): Uint8Array {
  if (!/^\d+$/.test(orderNumber) || !/^[A-Z0-9]+$/.test(shortId)) {
    throw new Error('Invalid label');
  }

  const header = asciiPrinterHeader(workspaceName) || 'XOLT SERVICE';
  const qr = mode === 'raster' && canvas ? escPosRaster(canvas) : escPosQr(url);

  return concat([
    new Uint8Array([27, 64, 27, 97, 1, 27, 69, 1]),
    encode(`${header}\n`),
    new Uint8Array([27, 69, 0]),
    encode(`Order #${orderNumber}\n`),
    qr,
    // Keep this feed deliberately short; three extra line feeds can advance a
    // gap-sensing label printer onto the next sticker.
    encode(`\n${shortId}\n`),
  ]);
}

export async function printBluetooth(profile: PrinterProfile, data: Uint8Array): Promise<void> {
  const bluetooth = (navigator as Navigator & { bluetooth?: BluetoothNavigator }).bluetooth;
  if (!bluetooth) {
    throw new Error('Web Bluetooth LE mavjud emas. Brauzer orqali chop eting.');
  }

  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(profile.serviceUuid) || !uuidPattern.test(profile.characteristicUuid)) {
    throw new Error('Printer GATT UUID sozlamalarini tekshiring.');
  }

  const device = await bluetooth.requestDevice({
    filters: [{ services: [profile.serviceUuid] }],
    optionalServices: [profile.serviceUuid],
  });

  try {
    if (!device.gatt) throw new Error('GATT mavjud emas');
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(profile.serviceUuid);
    const characteristic = await service.getCharacteristic(profile.characteristicUuid);
    const chunkSize = Math.max(1, Math.min(180, profile.chunkSize ?? 20));

    for (let offset = 0; offset < data.length; offset += chunkSize) {
      const part = data.slice(offset, offset + chunkSize);

      if (
        characteristic.properties.writeWithoutResponse &&
        characteristic.writeValueWithoutResponse
      ) {
        await characteristic.writeValueWithoutResponse(part);
      } else if (characteristic.properties.write && characteristic.writeValueWithResponse) {
        await characteristic.writeValueWithResponse(part);
      } else if (characteristic.properties.write && characteristic.writeValue) {
        await characteristic.writeValue(part);
      } else {
        throw new Error('Characteristic is not writable');
      }

      // A short pause avoids overfilling small BLE printer buffers.
      await new Promise((resolve) => setTimeout(resolve, 8));
    }
  } finally {
    device.gatt?.disconnect();
  }
}

// ─── Fixed browser-print page contract ──────────────────────────────────────

/** Physical sticker: one 58 × 40 mm page per label. */
export const LABEL_PAGE_WIDTH_MM = 58;
export const LABEL_PAGE_HEIGHT_MM = 40;

/** Maximum content box: 2 mm of clearance on every side of the sticker. */
export const LABEL_SAFE_WIDTH_MM = 54;
export const LABEL_SAFE_HEIGHT_MM = 36;

/**
 * Legacy orientations stay in the type for compatibility with older callers
 * and calibration screens. Normal label printing now normalizes old 90° values
 * to horizontal so stale settings cannot turn a 58 × 40 mm label into a column.
 */
export type LabelOrientation =
  | 'horizontal'
  | 'upside-down'
  | 'vertical'
  | 'vertical-reverse'
  | 'portrait'
  | 'portrait-reverse';

export const LABEL_ORIENTATION_KEY = 'xolt-label-orientation';

/** Only orientations that preserve the 58 × 40 mm landscape stock are offered. */
export const LABEL_ORIENTATION_OPTIONS: { value: LabelOrientation; key: string }[] = [
  { value: 'horizontal', key: 'labelOrientationHorizontal' },
  { value: 'upside-down', key: 'labelOrientationUpsideDown' },
];

const ORIENTATION_CLASS: Record<LabelOrientation, string> = {
  horizontal: 'label-orientation-horizontal',
  'upside-down': 'label-orientation-upside-down',
  vertical: 'label-orientation-vertical',
  'vertical-reverse': 'label-orientation-vertical-reverse',
  portrait: 'label-orientation-portrait',
  'portrait-reverse': 'label-orientation-portrait-reverse',
};

export type LabelRotationResult = 'upright' | 'cw' | 'ccw' | 'flip';
export const LABEL_ROTATION_FIX: Record<LabelRotationResult, LabelOrientation> = {
  upright: 'horizontal',
  cw: 'vertical-reverse',
  ccw: 'vertical',
  flip: 'upside-down',
};

/** Every supported browser page request stays at the actual sticker size. */
export const LABEL_PAGE_BOX: Record<LabelOrientation, { width: number; height: number }> = {
  horizontal: { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  'upside-down': { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  vertical: { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  'vertical-reverse': { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  portrait: { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  'portrait-reverse': { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
};

/**
 * Old installations may have a saved `vertical` or `portrait` value. Ignore
 * those legacy values for normal labels; the physical 58 × 40 mm stock is
 * landscape. A 180° flip remains available if a particular driver needs it.
 */
export function readLabelOrientation(): LabelOrientation {
  try {
    const saved = readLocal(LABEL_ORIENTATION_KEY);
    if (saved === 'upside-down') return saved;
  } catch {
    // Storage may be denied; use the fixed landscape default.
  }
  return 'horizontal';
}

function applyPrintClasses(rootId: string, orientation: LabelOrientation): () => void {
  const orientationClasses = Object.values(ORIENTATION_CLASS);
  document.body.classList.remove(
    'printing-labels',
    'printing-thermal-print-root',
    'printing-label-print-root',
    ...orientationClasses,
  );

  const classes = ['printing-labels', `printing-${rootId}`, ORIENTATION_CLASS[orientation]];
  document.body.classList.add(...classes);

  // Keep the page rule fixed even if an older global stylesheet sets another
  // size. The CSS file declares the same size as a no-JS/print fallback.
  document.getElementById('xolt-label-page-box')?.remove();
  const pageStyle = document.createElement('style');
  pageStyle.id = 'xolt-label-page-box';
  pageStyle.textContent = `@page { size: ${LABEL_PAGE_WIDTH_MM}mm ${LABEL_PAGE_HEIGHT_MM}mm; margin: 0; }`;
  (document.head ?? document.body).append(pageStyle);

  return () => {
    document.body.classList.remove(...classes);
    pageStyle.remove();
  };
}

// ─── Shared label card ──────────────────────────────────────────────────────

export interface ThermalLabelDetails {
  name?: string;
  ownerName?: string;
  phone?: string;
  scanHint?: string;
}

interface LabelCardContent extends ThermalLabelDetails {
  orderNumber: string;
  shortId: string;
  qrSrc: string;
  workspaceName?: string;
  logoUrl?: string | null;
}

function buildLabelCard(content: LabelCardContent, images: HTMLImageElement[]): HTMLElement {
  const card = document.createElement('section');
  card.className = 'print-label';

  const head = document.createElement('header');
  head.className = 'print-label-head';

  const brand = document.createElement('div');
  brand.className = 'print-label-brand';

  if (content.logoUrl) {
    const logo = document.createElement('img');
    logo.className = 'print-label-logo';
    logo.src = content.logoUrl;
    logo.alt = '';
    brand.append(logo);
    images.push(logo);
  }

  const heading = document.createElement('h2');
  heading.textContent = content.workspaceName?.trim() || 'XOLT';
  brand.append(heading);

  const order = document.createElement('span');
  order.className = 'print-label-order';
  order.textContent = `#${content.orderNumber}`;
  head.append(brand, order);

  const qr = document.createElement('div');
  qr.className = 'print-label-qr';

  const qrImage = document.createElement('img');
  qrImage.className = 'print-label-qr-img';
  qrImage.src = content.qrSrc;
  qrImage.alt = 'QR';
  images.push(qrImage);

  const short = document.createElement('p');
  short.className = 'print-label-short';
  short.textContent = content.shortId;
  qr.append(qrImage, short);

  const info = document.createElement('div');
  info.className = 'print-label-info';

  if (content.name?.trim()) {
    const device = document.createElement('h3');
    device.className = 'print-label-device';
    device.textContent = content.name.trim();
    info.append(device);
  }
  if (content.ownerName?.trim()) {
    const owner = document.createElement('p');
    owner.className = 'print-label-owner';
    owner.textContent = content.ownerName.trim();
    info.append(owner);
  }
  if (content.phone?.trim()) {
    const phone = document.createElement('p');
    phone.className = 'print-label-phone';
    phone.textContent = content.phone.trim();
    info.append(phone);
  }

  // Landscape label: device information on the left, QR on the right.
  const body = document.createElement('div');
  body.className = 'print-label-body';
  body.append(info, qr);
  card.append(head, body);

  if (content.scanHint?.trim()) {
    const hint = document.createElement('p');
    hint.className = 'print-label-hint';
    hint.textContent = content.scanHint.trim();
    card.append(hint);
  }

  return card;
}

function createPage(orientation: LabelOrientation): HTMLDivElement {
  const page = document.createElement('div');
  page.className = 'print-label-page';
  page.dataset.orientation = orientation;
  return page;
}

async function finishPrint(
  root: HTMLElement,
  rootId: string,
  images: HTMLImageElement[],
  orientation: LabelOrientation,
): Promise<void> {
  // Clear remnants from a print dialog that did not dispatch `afterprint`.
  document.getElementById('thermal-print-root')?.remove();
  document.getElementById('label-print-root')?.remove();

  document.body.append(root);
  const resetClasses = applyPrintClasses(rootId, orientation);
  let cleaned = false;
  let fallbackTimer = 0;

  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer) window.clearTimeout(fallbackTimer);
    window.removeEventListener('afterprint', clean);
    root.remove();
    resetClasses();
  };

  // Wait for QR/logo images, fonts, and one layout pass before opening print.
  await Promise.all(
    images.map((image) =>
      typeof image.decode === 'function' ? image.decode().catch(() => undefined) : Promise.resolve(),
    ),
  );
  await document.fonts?.ready.catch(() => undefined);
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  });

  window.addEventListener('afterprint', clean, { once: true });
  fallbackTimer = window.setTimeout(clean, 60_000);

  try {
    window.print();
  } catch (error) {
    clean();
    throw error;
  }
}

/** Print one 58 × 40 mm label, with all content constrained to 54 × 36 mm. */
export async function printBrowserLabel(
  canvas: HTMLCanvasElement,
  orderNumber: string,
  shortId: string,
  workspaceName?: string,
  logoUrl?: string | null,
  details?: ThermalLabelDetails,
): Promise<void> {
  const orientation = readLabelOrientation();
  const root = createPage(orientation);
  root.id = 'thermal-print-root';
  const images: HTMLImageElement[] = [];

  root.append(
    buildLabelCard(
      {
        orderNumber,
        shortId,
        qrSrc: canvas.toDataURL('image/png'),
        workspaceName,
        logoUrl,
        ...(details ?? {}),
      },
      images,
    ),
  );

  await finishPrint(root, 'thermal-print-root', images, orientation);
}

export interface LabelSheetItem {
  orderNumber: string;
  shortId: string;
  name: string;
  ownerName: string;
  /** Pre-formatted for display. */
  phone: string;
  publicUrl: string;
}

export interface LabelSheetText {
  client?: string;
  phone?: string;
  scanHint: string;
  workspaceName?: string;
  logoUrl?: string | null;
}

/** Print a batch: exactly one 58 × 40 mm page for each item. */
export async function printBrowserLabelSheet(
  items: LabelSheetItem[],
  text: LabelSheetText,
): Promise<void> {
  if (!items.length) return;

  const qr = await import('qrcode');
  const root = document.createElement('div');
  root.id = 'label-print-root';
  const images: HTMLImageElement[] = [];
  const orientation = readLabelOrientation();

  for (const item of items) {
    const page = createPage(orientation);
    page.append(
      buildLabelCard(
        {
          orderNumber: item.orderNumber,
          shortId: item.shortId,
          qrSrc: await qr.toDataURL(item.publicUrl, {
            width: 512,
            margin: 1,
            errorCorrectionLevel: 'M',
            color: { dark: '#000000', light: '#ffffff' },
          }),
          workspaceName: text.workspaceName,
          logoUrl: text.logoUrl,
          name: item.name,
          ownerName: item.ownerName,
          phone: item.phone,
          scanHint: text.scanHint,
        },
        images,
      ),
    );
    root.append(page);
  }

  await finishPrint(root, 'label-print-root', images, orientation);
}

/** Print a 58 × 40 mm calibration sticker; the inner frame is 54 × 36 mm. */
export async function printLabelTest(
  orientation: LabelOrientation,
  label: string,
): Promise<void> {
  const root = createPage(orientation);
  root.id = 'label-print-root';

  const card = document.createElement('section');
  card.className = 'print-label print-label-test';

  const frame = document.createElement('div');
  frame.className = 'print-label-test-frame';

  const arrow = document.createElement('span');
  arrow.className = 'print-label-test-arrow';
  arrow.textContent = '↑';

  const size = document.createElement('strong');
  size.className = 'print-label-test-size';
  size.textContent = `${LABEL_SAFE_WIDTH_MM} × ${LABEL_SAFE_HEIGHT_MM} mm`;

  const mode = document.createElement('span');
  mode.className = 'print-label-test-mode';
  mode.textContent = label;

  const ruler = document.createElement('div');
  ruler.className = 'print-label-test-ruler';
  const rulerText = document.createElement('small');
  rulerText.textContent = '10 mm';
  ruler.append(rulerText);

  const note = document.createElement('small');
  note.className = 'print-label-test-note';
  note.textContent = 'Sinov yorlig‘i · XOLT';

  frame.append(arrow, size, mode, ruler, note);
  card.append(frame);
  root.append(card);

  await finishPrint(root, 'label-print-root', [], orientation);
}
