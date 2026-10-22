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
export function buildLabel(
  orderNumber: string,
  shortId: string,
  url: string,
  canvas?: HTMLCanvasElement,
  mode: 'native' | 'raster' = 'native',
) {
  // Only ASCII on the printer: Uzbek characters require a model-specific code page.
  if (!/^\d+$/.test(orderNumber) || !/^[A-Z0-9]+$/.test(shortId)) throw new Error('Invalid label');
  return concat([
    new Uint8Array([27, 64, 27, 97, 1, 27, 69, 1]),
    encode('XOLT SERVICE\n'),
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
export function printBrowserLabel(canvas: HTMLCanvasElement, orderNumber: string, shortId: string) {
  document.getElementById('thermal-print-root')?.remove();
  const root = document.createElement('div');
  root.id = 'thermal-print-root';
  const heading = document.createElement('h2');
  heading.textContent = 'XOLT';
  const order = document.createElement('h3');
  order.textContent = '#' + orderNumber;
  const image = document.createElement('img');
  image.src = canvas.toDataURL('image/png');
  image.alt = 'QR';
  const short = document.createElement('p');
  short.textContent = shortId;
  root.append(heading, order, image, short);
  document.body.append(root);
  const clean = () => root.remove();
  window.addEventListener('afterprint', clean, { once: true });
  window.print();
  setTimeout(clean, 30000);
}
