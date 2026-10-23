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
  const transliterated = name
    .replace(/[‘’ʻʼ`]/g, "'")
    .replace(/[\u0400-\u04ff]/g, (ch) => {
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
export interface ThermalLabelDetails {
  name?: string;
  ownerName?: string;
  phone?: string;
  scanHint?: string;
}

export async function printBrowserLabel(
  canvas: HTMLCanvasElement,
  orderNumber: string,
  shortId: string,
  workspaceName?: string,
  logoUrl?: string | null,
  details?: ThermalLabelDetails,
) {
  document.getElementById('thermal-print-root')?.remove();
  const root = document.createElement('div');
  root.id = 'thermal-print-root';
  const card = document.createElement('section');
  card.className = 'thermal-label';
  const head = document.createElement('header');
  const brand = document.createElement('div');
  brand.className = 'thermal-label-brand';
  const images: HTMLImageElement[] = [];
  if (logoUrl) {
    const logo = document.createElement('img');
    logo.className = 'thermal-logo-img';
    logo.src = logoUrl;
    logo.alt = '';
    brand.append(logo);
    images.push(logo);
  }
  const heading = document.createElement('h2');
  heading.textContent = workspaceName?.trim() || 'XOLT';
  brand.append(heading);
  const order = document.createElement('span');
  order.className = 'thermal-label-order';
  order.textContent = '#' + orderNumber;
  head.append(brand, order);

  const body = document.createElement('div');
  const hasDetails = Boolean(details?.name || details?.ownerName || details?.phone);
  body.className = hasDetails
    ? 'thermal-label-body'
    : 'thermal-label-body thermal-label-body-centered';
  if (hasDetails) {
    const info = document.createElement('div');
    info.className = 'thermal-label-info';
    if (details?.name) {
      const name = document.createElement('h3');
      name.textContent = details.name;
      info.append(name);
    }
    if (details?.ownerName || details?.phone) {
      const meta = document.createElement('div');
      meta.className = 'thermal-label-meta';
      if (details.ownerName) {
        const owner = document.createElement('p');
        owner.className = 'thermal-label-owner';
        owner.textContent = details.ownerName;
        meta.append(owner);
      }
      if (details.phone) {
        const phone = document.createElement('p');
        phone.className = 'thermal-label-phone';
        phone.textContent = details.phone;
        meta.append(phone);
      }
      info.append(meta);
    }
    body.append(info);
  }
  const qrBox = document.createElement('div');
  qrBox.className = 'thermal-label-qr';
  const image = document.createElement('img');
  image.className = 'thermal-qr-img';
  image.src = canvas.toDataURL('image/png');
  image.alt = 'QR';
  images.push(image);
  const short = document.createElement('p');
  short.className = 'thermal-label-short';
  short.textContent = shortId;
  qrBox.append(image, short);
  body.append(qrBox);

  card.append(head, body);
  if (details?.scanHint) {
    const hint = document.createElement('p');
    hint.className = 'thermal-label-hint';
    hint.textContent = details.scanHint;
    card.append(hint);
  }
  root.append(card);
  document.body.append(root);
  const clean = () => root.remove();
  window.addEventListener('afterprint', clean, { once: true });
  // Wait until the QR data URL (and optional logo) are actually paintable:
  // printing right after setting `src` could produce a blank image on slow devices.
  await Promise.all(images.map((img) => img.decode().catch(() => undefined)));
  window.print();
  setTimeout(clean, 30000);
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
 * Print several device labels on A4 (browser print → paper or "Save as
 * PDF"). The sheet is a 2×4 equal grid per page (8 labels) with dashed cut
 * guides and gaps between labels; extra devices flow onto following pages. Layout
 * lives in globals.css under `#a4-label-print-root` (named @page), this
 * only builds the DOM — with textContent throughout, like the thermal path.
 */
export async function printBrowserLabelSheet(items: LabelSheetItem[], text: LabelSheetText) {
  if (!items.length) return;
  const qr = await import('qrcode');
  document.getElementById('a4-label-print-root')?.remove();
  const root = document.createElement('div');
  root.id = 'a4-label-print-root';
  const images: HTMLImageElement[] = [];
  const centerName = text.workspaceName?.trim() || 'XOLT';
  for (const item of items) {
    const cell = document.createElement('section');
    cell.className = 'a4-label';
    const head = document.createElement('header');
    const brandWrap = document.createElement('div');
    brandWrap.className = 'a4-label-brand';
    if (text.logoUrl) {
      const logo = document.createElement('img');
      logo.className = 'a4-label-logo';
      logo.src = text.logoUrl;
      logo.alt = '';
      brandWrap.append(logo);
      images.push(logo);
    }
    const brand = document.createElement('strong');
    brand.textContent = centerName;
    brandWrap.append(brand);
    const order = document.createElement('span');
    order.textContent = '#' + item.orderNumber;
    head.append(brandWrap, order);
    const name = document.createElement('h3');
    name.textContent = item.name;
    const meta = document.createElement('div');
    meta.className = 'a4-label-meta';
    const owner = document.createElement('p');
    owner.className = 'a4-label-owner';
    owner.textContent = item.ownerName;
    const phone = document.createElement('p');
    phone.className = 'a4-label-phone';
    phone.textContent = item.phone;
    meta.append(owner, phone);
    const image = document.createElement('img');
    image.className = 'a4-label-qr-img';
    image.alt = 'QR';
    image.src = await qr.toDataURL(item.publicUrl, {
      width: 512,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#17291d', light: '#ffffff' },
    });
    const short = document.createElement('p');
    short.className = 'a4-label-short';
    short.textContent = item.shortId;
    const hint = document.createElement('p');
    hint.className = 'a4-label-hint';
    hint.textContent = text.scanHint;
    // Compact row layout so eight labels fit a page: text on the left,
    // QR (with short code under it) on the right, small logo before the brand name.
    const info = document.createElement('div');
    info.className = 'a4-label-info';
    info.append(name, meta);
    const qrBox = document.createElement('div');
    qrBox.className = 'a4-label-qr';
    qrBox.append(image, short);
    const body = document.createElement('div');
    body.className = 'a4-label-body';
    body.append(info, qrBox);
    cell.append(head, body, hint);
    root.append(cell);
    images.push(image);
  }
  document.body.append(root);
  document.body.classList.add('printing-a4-labels');
  const clean = () => {
    root.remove();
    document.body.classList.remove('printing-a4-labels');
  };
  window.addEventListener('afterprint', clean, { once: true });
  // data: URLs decode almost instantly, but never open the print dialog
  // before every QR is actually paintable.
  await Promise.all(images.map((img) => img.decode().catch(() => undefined)));
  window.print();
  setTimeout(clean, 30000);
}
