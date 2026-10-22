import { api } from './api';

/** Reject absurdly large source files before decoding them in memory. */
const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 50_000_000;
/**
 * Local (D1) storage has a 2 MB row limit and proxy/network budgets are small,
 * so every upload is compressed to comfortably less than one megabyte.
 */
const TARGET_BYTES = 850 * 1024;

const unreadable = 'Bu rasmni brauzer o‘qiy olmadi. JPEG yoki PNG formatda qayta yuboring.';

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

/**
 * Decode any image the browser understands. Validation is based on the
 * contents, not on `file.type`: phones often report `image/heic` or an empty
 * MIME type for ordinary photos, which used to be rejected before decoding.
 */
async function decode(file: Blob): Promise<Decoded> {
  if (file.size > MAX_INPUT_BYTES) throw new Error('Rasm 20 MB dan oshmasin');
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
      /* Fall back to an <img> element; some browsers lack HEIC support here. */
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

export async function uploadImage(file: Blob, kind: 'equipment' | 'receipt' | 'avatar') {
  const optimized = await optimizeImage(file, kind === 'avatar' ? 512 : 1600);
  const form = new FormData();
  form.set('image', optimized, `${kind}.jpg`);
  form.set('kind', kind);
  return api<{ id: string; url: string }>('/api/uploads', { method: 'POST', body: form });
}
