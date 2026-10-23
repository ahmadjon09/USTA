/**
 * XOLT — PRINT MODULE
 * Everything that prints lives in this one file, and the styles live in
 * app/print.css:
 *
 *   • ESC/POS byte building + Web Bluetooth (direct thermal printer)
 *   • the label layout contract (58 × 40 mm sticker, 50 × 30 mm safe area)
 *   • the shared card builder
 *   • SINGLE label print   → printBrowserLabel()      → #thermal-print-root
 *   • BATCH label print    → printBrowserLabelSheet() → #label-print-root
 *   • calibration sticker  → printLabelTest()
 *
 * Both single and batch build the very same card, so a device looks identical
 * on a one-off sticker and on a sheet of many.
 */

import { readLocal } from './storage';

// Web Bluetooth only supports BLE GATT, not Bluetooth Classic/SPP or iOS Safari.
// UUIDs/command support are model-specific; obtain them from the printer vendor.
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
const encode = (s: string) => new TextEncoder().encode(s);
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}
export function escPosQr(url: string): Uint8Array {
  const data = encode(url);
  if (data.length > 2000) throw new Error('QR URL too long');
  const n = data.length + 3;
  return concat([
    new Uint8Array([29, 40, 107, 4, 0, 49, 65, 50, 0]),
    new Uint8Array([29, 40, 107, 3, 0, 49, 67, 4]),
    new Uint8Array([29, 40, 107, 3, 0, 49, 69, 49]),
    new Uint8Array([29, 40, 107, n & 255, n >> 8, 49, 80, 48]),
    data,
    new Uint8Array([29, 40, 107, 3, 0, 49, 81, 48]),
  ]);
}
export function escPosRaster(canvas: HTMLCanvasElement): Uint8Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  const w = Math.ceil(canvas.width / 8),
    h = canvas.height;
  const pixels = ctx.getImageData(0, 0, canvas.width, h).data;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 384) data[y * w + (x >> 3)] |= 128 >> x % 8;
    }
  return concat([new Uint8Array([29, 118, 48, 0, w & 255, w >> 8, h & 255, h >> 8]), data]);
}
function asciiPrinterHeader(name?: string) {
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
  const transliterated = name.replace(/[‘’ʻʼ`]/g, "'").replace(/[\u0400-\u04ff]/g, (ch) => {
    const lower = ch.toLowerCase();
    const mapped = cyrillicMap[lower] ?? '';
    return ch === lower ? mapped : mapped.toUpperCase();
  });
  return transliterated
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}
export function buildLabel(
  orderNumber: string,
  shortId: string,
  url: string,
  canvas?: HTMLCanvasElement,
  mode: 'native' | 'raster' = 'native',
  workspaceName?: string,
) {
  // Only ASCII on the printer: Uzbek characters require a model-specific code page.
  if (!/^\d+$/.test(orderNumber) || !/^[A-Z0-9]+$/.test(shortId)) throw new Error('Invalid label');
  const header = asciiPrinterHeader(workspaceName) || 'XOLT SERVICE';
  return concat([
    new Uint8Array([27, 64, 27, 97, 1, 27, 69, 1]),
    encode(`${header}\n`),
    new Uint8Array([27, 69, 0]),
    encode(`Order #${orderNumber}\n`),
    mode === 'raster' && canvas ? escPosRaster(canvas) : escPosQr(url),
    encode(`\n${shortId}\n\n\n`),
  ]);
}
export async function printBluetooth(profile: PrinterProfile, data: Uint8Array) {
  const bluetooth = (navigator as Navigator & { bluetooth?: BluetoothNavigator }).bluetooth;
  if (!bluetooth) throw new Error('Web Bluetooth LE mavjud emas. Brauzer orqali chop eting.');
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!valid.test(profile.serviceUuid) || !valid.test(profile.characteristicUuid))
    throw new Error('Printer GATT UUID sozlamalarini tekshiring.');
  const device = await bluetooth.requestDevice({
    filters: [{ services: [profile.serviceUuid] }],
    optionalServices: [profile.serviceUuid],
  });
  try {
    if (!device.gatt) throw new Error('GATT mavjud emas');
    const server = await device.gatt.connect(),
      service = await server.getPrimaryService(profile.serviceUuid),
      characteristic = await service.getCharacteristic(profile.characteristicUuid);
    const chunk = Math.max(1, Math.min(180, profile.chunkSize ?? 20));
    for (let i = 0; i < data.length; i += chunk) {
      const part = data.slice(i, i + chunk);
      if (
        characteristic.properties.writeWithoutResponse &&
        characteristic.writeValueWithoutResponse
      )
        await characteristic.writeValueWithoutResponse(part);
      else if (characteristic.writeValueWithResponse)
        await characteristic.writeValueWithResponse(part);
      else if (characteristic.writeValue) await characteristic.writeValue(part);
      else throw new Error('Characteristic is not writable');
      await new Promise((r) => setTimeout(r, 8));
    }
  } finally {
    device.gatt?.disconnect();
  }
}
/** Physical label size: one 58 × 40 mm sticker per printed page. */
export const LABEL_PAGE_WIDTH_MM = 58;
export const LABEL_PAGE_HEIGHT_MM = 40;
/**
 * The printed content stays inside 50 × 30 mm even though the sticker is
 * 58 × 40 mm. The 4 mm / 5 mm border absorbs feed error and driver offsets,
 * so nothing is clipped at the sticker edge or spills onto the next label.
 */
export const LABEL_SAFE_WIDTH_MM = 50;
export const LABEL_SAFE_HEIGHT_MM = 30;

/**
 * Which way the label content is laid out inside the 58 × 40 mm page.
 * `horizontal` prints exactly what is designed (nothing is rotated) and is
 * the default. Some Windows drivers turn a wider-than-tall page by 90°; the
 * `vertical` variants pre-rotate the content so those stickers still end up
 * readable.
 */
export type LabelOrientation =
  | 'horizontal'
  | 'upside-down'
  | 'vertical'
  | 'vertical-reverse'
  | 'portrait'
  | 'portrait-reverse';
export const LABEL_ORIENTATION_KEY = 'xolt-label-orientation';
export const LABEL_ORIENTATION_OPTIONS: { value: LabelOrientation; key: string }[] = [
  { value: 'horizontal', key: 'labelOrientationHorizontal' },
  { value: 'vertical-reverse', key: 'labelOrientationVerticalReverse' },
  { value: 'vertical', key: 'labelOrientationVertical' },
  { value: 'upside-down', key: 'labelOrientationUpsideDown' },
  { value: 'portrait', key: 'labelOrientationPortrait' },
  { value: 'portrait-reverse', key: 'labelOrientationPortraitReverse' },
];
const ORIENTATION_CLASS: Record<LabelOrientation, string> = {
  horizontal: 'label-orientation-horizontal',
  'upside-down': 'label-orientation-upside-down',
  vertical: 'label-orientation-vertical',
  'vertical-reverse': 'label-orientation-vertical-reverse',
  portrait: 'label-orientation-portrait',
  'portrait-reverse': 'label-orientation-portrait-reverse',
};

/**
 * How the test sticker came out → which layout compensates for it.
 * The browser (or the driver) is rotating the page; pre-rotating the content
 * by the same amount in the opposite direction puts the label back upright.
 */
export type LabelRotationResult = 'upright' | 'cw' | 'ccw' | 'flip';
export const LABEL_ROTATION_FIX: Record<LabelRotationResult, LabelOrientation> = {
  upright: 'horizontal',
  // The text came out turned clockwise, so turn it counter-clockwise here.
  cw: 'vertical-reverse',
  ccw: 'vertical',
  flip: 'upside-down',
};

/**
 * The page box each mode asks the browser for. `horizontal` matches a 58 × 40
 * sticker directly; the `portrait` modes ask for a 40 × 58 page so a driver
 * that rotates landscape pages (Windows "Книжная" with a 58 × 40 stock) turns
 * it back into a proper label instead of cutting it in half.
 */
export const LABEL_PAGE_BOX: Record<LabelOrientation, { width: number; height: number }> = {
  horizontal: { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  'upside-down': { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  vertical: { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  'vertical-reverse': { width: LABEL_PAGE_WIDTH_MM, height: LABEL_PAGE_HEIGHT_MM },
  portrait: { width: LABEL_PAGE_HEIGHT_MM, height: LABEL_PAGE_WIDTH_MM },
  'portrait-reverse': { width: LABEL_PAGE_HEIGHT_MM, height: LABEL_PAGE_WIDTH_MM },
};

/** Stored per device; defaults to the untouched (horizontal) layout. */
export function readLabelOrientation(): LabelOrientation {
  try {
    const saved = readLocal(LABEL_ORIENTATION_KEY);
    if (saved && saved in ORIENTATION_CLASS) return saved as LabelOrientation;
  } catch {
    /* Storage may be denied; fall back to the default. */
  }
  return 'horizontal';
}

function applyPrintClasses(rootId: string, orientation: LabelOrientation) {
  const classes = ['printing-labels', `printing-${rootId}`, ORIENTATION_CLASS[orientation]];
  document.body.classList.add(...classes);
  // @page cannot be switched with a body class, so the page box is injected
  // for the duration of this job only.
  const box = LABEL_PAGE_BOX[orientation];
  const style = document.createElement('style');
  style.id = 'xolt-label-page-box';
  style.textContent = `@page { size: ${box.width}mm ${box.height}mm; margin: 0 }`;
  document.getElementById('xolt-label-page-box')?.remove();
  (document.head ?? document.body).append(style);
  return () => {
    classes.forEach((name) => document.body.classList.remove(name));
    style.remove();
  };
}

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

function buildLabelCard(content: LabelCardContent, images: HTMLImageElement[]) {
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
  order.textContent = '#' + content.orderNumber;
  head.append(brand, order);

  const qr = document.createElement('div');
  qr.className = 'print-label-qr';
  const image = document.createElement('img');
  image.className = 'print-label-qr-img';
  image.src = content.qrSrc;
  image.alt = 'QR';
  images.push(image);
  const short = document.createElement('p');
  short.className = 'print-label-short';
  short.textContent = content.shortId;
  qr.append(image, short);

  const info = document.createElement('div');
  info.className = 'print-label-info';
  if (content.name) {
    const device = document.createElement('h3');
    device.className = 'print-label-device';
    device.textContent = content.name;
    info.append(device);
  }
  if (content.ownerName) {
    const owner = document.createElement('p');
    owner.className = 'print-label-owner';
    owner.textContent = content.ownerName;
    info.append(owner);
  }
  if (content.phone) {
    const phone = document.createElement('p');
    phone.className = 'print-label-phone';
    phone.textContent = content.phone;
    info.append(phone);
  }

  // info first, QR second: the horizontal card reads left → right, and the
  // portrait variants flip the same two blocks into a column.
  const body = document.createElement('div');
  body.className = 'print-label-body';
  body.append(info, qr);
  card.append(head, body);
  if (content.scanHint) {
    const hint = document.createElement('p');
    hint.className = 'print-label-hint';
    hint.textContent = content.scanHint;
    card.append(hint);
  }
  return card;
}

function createPage(orientation: LabelOrientation) {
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
) {
  document.body.append(root);
  const resetClasses = applyPrintClasses(rootId, orientation);
  const clean = () => {
    root.remove();
    resetClasses();
  };
  window.addEventListener('afterprint', clean, { once: true });
  // Wait until the QR data URL (and optional logo) are actually paintable:
  // printing right after setting `src` could produce a blank image on slow devices.
  await Promise.all(images.map((img) => img.decode().catch(() => undefined)));
  window.print();
  setTimeout(clean, 30000);
}

/**
 * Print one device label on a 58 × 40 mm sticker (browser print → paper or
 * "Save as PDF"). Layout lives in globals.css under `.print-label-page`.
 */
export async function printBrowserLabel(
  canvas: HTMLCanvasElement,
  orderNumber: string,
  shortId: string,
  workspaceName?: string,
  logoUrl?: string | null,
  details?: ThermalLabelDetails,
) {
  document.getElementById('thermal-print-root')?.remove();
  document.getElementById('label-print-root')?.remove();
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
        ...details,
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

/**
 * Print several device labels — exactly one 58 × 40 mm sticker per page, the
 * same layout and the same content as the single-label print, always centered
 * on the page. Extra devices simply flow onto the following labels.
 */
export async function printBrowserLabelSheet(items: LabelSheetItem[], text: LabelSheetText) {
  if (!items.length) return;
  const qr = await import('qrcode');
  document.getElementById('label-print-root')?.remove();
  document.getElementById('thermal-print-root')?.remove();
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

/**
 * Print a single calibration sticker with the current orientation: a 1 mm
 * frame, the exact page size, a 10 mm scale check and the mode name. It makes
 * a driver problem obvious in one try — the right result is one upright label
 * whose frame sits ~1 mm inside the sticker edges.
 */
export async function printLabelTest(orientation: LabelOrientation, label: string) {
  document.getElementById('label-print-root')?.remove();
  document.getElementById('thermal-print-root')?.remove();
  const root = createPage(orientation);
  root.id = 'label-print-root';
  const card = document.createElement('section');
  card.className = 'print-label print-label-test';
  const frame = document.createElement('div');
  frame.className = 'print-label-test-frame';
  // An arrow shows which way is "up": if it does not point to the top of the
  // sticker, the page is being rotated somewhere (browser or driver) and the
  // matching orientation mode is the fix.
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
