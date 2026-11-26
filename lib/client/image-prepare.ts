/** Reject absurdly large source files before decoding them in memory. */
export const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 50_000_000;
/**
 * Local (D1) storage has a 2 MB row limit and proxy/network budgets are small,
 * so every upload is compressed to comfortably less than one megabyte.
 */
const TARGET_BYTES = 850 * 1024;

/**
 * `accept` value for every photo picker. Browsers decode the common formats
 * natively; HEIC/HEIF and TIFF are converted in this module before drawing.
 */
export const IMAGE_ACCEPT = 'image/*,.heic,.heif,.hif,.tif,.tiff,.avif,.bmp,.gif,.webp';

const unreadable =
  'Bu rasmni o‘qib bo‘lmadi. JPEG, PNG, HEIC yoki boshqa oddiy rasm formatini yuboring.';

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

/** Browser-native decode: ImageBitmap first, then an <img> element. */
async function decodeNative(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      /* Fall back to an <img> element for formats only the DOM decoder handles. */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error(unreadable);
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(unreadable);
  }
}

function startsWithBytes(bytes: Uint8Array, signature: number[], offset = 0) {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/** Lightweight magic-number checks; they only choose which decoder to try. */
async function sniffLegacy(file: Blob): Promise<'heic' | 'tiff' | null> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const brand = String.fromCharCode(...head.slice(8, 12));
  if (
    startsWithBytes(head, [0x66, 0x74, 0x79, 0x70], 4) &&
    /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|hif1)$/.test(brand)
  )
    return 'heic';
  if (
    startsWithBytes(head, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(head, [0x4d, 0x4d, 0x00, 0x2a])
  )
    return 'tiff';
  return null;
}

/** HEIC/HEIF (every iPhone photo, many Android cameras) via a lazily loaded decoder. */
async function decodeHeic(file: Blob): Promise<Decoded> {
  const { heicTo } = await import('heic-to/csp');
  const bitmap = await heicTo({
    blob: file,
    type: 'bitmap',
    options: { imageOrientation: 'from-image' },
  });
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    release: () => bitmap.close(),
  };
}

/** TIFF (scanners, some camera exports) via a small pure-JS decoder. */
async function decodeTiff(file: Blob): Promise<Decoded> {
  const UTIF = (await import('utif')).default;
  const buffer = await file.arrayBuffer();
  const [ifd] = UTIF.decode(buffer);
  if (!ifd) throw new Error(unreadable);
  UTIF.decodeImage(buffer, ifd);
  const width = ifd.width;
  const height = ifd.height;
  if (!width || !height) throw new Error(unreadable);
  const rgba = UTIF.toRGBA8(ifd);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error(unreadable);
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return { source: canvas, width, height, release: () => {} };
}

/**
 * Decode any image the browser or a bundled decoder understands. Validation is
 * based on the contents, not on `file.type`: phones often report `image/heic`
 * or an empty MIME type for ordinary photos.
 */
async function decode(file: Blob): Promise<Decoded> {
  if (file.size > MAX_INPUT_BYTES) throw new Error('Rasm 20 MB dan oshmasin');
  try {
    return await decodeNative(file);
  } catch (nativeError) {
    const legacy = await sniffLegacy(file).catch(() => null);
    if (legacy === 'heic') {
      try {
        return await decodeHeic(file);
      } catch {
        throw new Error('HEIC rasmni o‘qib bo‘lmadi. JPEG formatda saqlab qayta yuboring.');
      }
    }
    if (legacy === 'tiff') {
      try {
        return await decodeTiff(file);
      } catch {
        throw new Error(unreadable);
      }
    }
    throw nativeError;
  }
}

function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Rasmni tayyorlab bo‘lmadi'))),
      'image/jpeg',
      quality,
    ),
  );
}

function draw(
  source: CanvasImageSource,
  width: number,
  height: number,
  scale: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Rasmni tayyorlab bo‘lmadi');
  // JPEG has no alpha channel: white keeps transparent PNGs from turning black.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Validate a file and re-encode it as a reasonably sized JPEG. Dimensions are
 * capped, EXIF orientation is honoured, and quality/size are reduced until the
 * result fits both the API limit and the D1 fallback budget.
 */
export async function optimizeImage(
  file: Blob,
  maxDimension = 1600,
  quality = 0.82,
  maxBytes = TARGET_BYTES,
): Promise<Blob> {
  const decoded = await decode(file);
  try {
    if (decoded.width * decoded.height > MAX_PIXELS)
      throw new Error('Rasm o‘lchami juda katta (50 megapikseldan oshmasin)');
    let scale = Math.min(1, maxDimension / Math.max(decoded.width, decoded.height));
    let result: Blob | null = null;
    // Try progressively smaller canvases until the JPEG fits the byte budget.
    for (let attempt = 0; attempt < 5; attempt++) {
      const canvas = draw(decoded.source, decoded.width, decoded.height, scale);
      let currentQuality = quality,
        blob = await encode(canvas, currentQuality);
      while (blob.size > maxBytes && currentQuality > 0.55) {
        currentQuality -= 0.07;
        blob = await encode(canvas, currentQuality);
      }
      result = blob;
      if (blob.size <= maxBytes) break;
      const next = scale * 0.72;
      if (Math.min(canvas.width, canvas.height) * 0.72 < 160) break;
      scale = next;
    }
    if (!result) throw new Error('Rasmni tayyorlab bo‘lmadi');
    return result;
  } finally {
    decoded.release();
  }
}

/** Cheap pre-flight used before opening the avatar cropper. */
export async function validateImageFile(file: Blob) {
  const decoded = await decode(file);
  try {
    if (decoded.width * decoded.height > MAX_PIXELS)
      throw new Error('Rasm o‘lchami juda katta (50 megapikseldan oshmasin)');
  } finally {
    decoded.release();
  }
}

/**
 * Something an <img> tag can show. Browser-native files are returned as-is;
 * HEIC/TIFF are decoded and re-encoded as a JPEG preview (max 2048 px) so the
 * avatar cropper and previews work on every browser.
 */
export async function previewableImage(file: Blob): Promise<Blob> {
  if (!(await sniffLegacy(file).catch(() => null))) {
    await validateImageFile(file);
    return file;
  }
  const decoded = await decode(file);
  try {
    if (decoded.width * decoded.height > MAX_PIXELS)
      throw new Error('Rasm o‘lchami juda katta (50 megapikseldan oshmasin)');
    const scale = Math.min(1, 2048 / Math.max(decoded.width, decoded.height));
    return await encode(draw(decoded.source, decoded.width, decoded.height, scale), 0.92);
  } finally {
    decoded.release();
  }
}
