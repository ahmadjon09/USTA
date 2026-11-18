import 'server-only';
import type { Upload } from '@/lib/types';
import { isDemo, r2Uploads, runtimeEnv } from './env';
import { sniffImage, uploadToImgbb } from './imgbb';
import { readBounded, safeImgbbUrl } from './security';
import { AppError } from './errors';

/**
 * Where an uploaded image physically lives.
 *
 *   r2     Cloudflare R2 (binding `UPLOADS`) - the preferred store since 1.5.
 *   imgbb  The third-party imgbb API, used only when R2 is not configured or
 *          R2 fails and an IMGBB_API_KEY is present.
 *   d1     The bytes sit in the D1 row and are served by /api/images/<id>.
 *          Last resort, capped at 1.4 MB so the 2 MB row limit is honoured.
 */
export type StorageKind = 'r2' | 'imgbb' | 'd1';

/** Deterministic, tenant-scoped key: no extra column, no lookup table. */
export const r2WorkspacePrefix = (workspaceId: string) => `uploads/${workspaceId}/`;
export const r2Key = (workspaceId: string, id: string) => r2WorkspacePrefix(workspaceId) + id;

/**
 * The legacy `uploads.url` column still has `CHECK (url LIKE 'https://i.ibb.co/%')`
 * from 0001 (the table cannot be rebuilt: equipment references it with
 * ON DELETE RESTRICT). Locally stored rows keep a non-fetchable placeholder
 * there and `path` (`/api/images/<id>`) is the address every query returns.
 */
export const placeholderUrl = (id: string) => `https://i.ibb.co/local/${id}.jpg`;
const isPlaceholderUrl = (url: string) => /^https:\/\/i\.ibb\.co\/(local|r2)\//.test(url);

const describe = (error: unknown) =>
  String((error as { message?: string })?.message ?? error ?? 'unknown error').slice(0, 300);

/** Capability, not configuration: what this deployment can actually use now. */
export function storageBackend(): StorageKind {
  if (r2Uploads()) return 'r2';
  if (runtimeEnv().IMGBB_API_KEY) return 'imgbb';
  return 'd1';
}

export interface StoredImage {
  storage: StorageKind;
  /** Fetchable same-origin address, `/api/images/<id>`, for r2/d1 rows. */
  path?: string;
  /** External address (imgbb) or the legacy placeholder. */
  url: string;
  /** Base64 bytes when the row itself holds the image. */
  data?: string;
}

export interface NewImage {
  id: string;
  workspaceId: string;
  bytes: Uint8Array;
  mime: string;
  kind: Upload['kind'];
}

/**
 * Store one compressed image, degrading gracefully instead of failing the
 * upload: R2 → imgbb → D1 bytes. A third-party outage must never block the
 * service centre from registering a device with its photo.
 */
export async function storeImage({
  id,
  workspaceId,
  bytes,
  mime,
  kind,
}: NewImage): Promise<StoredImage> {
  const problems: string[] = [];
  // The local demo has no external accounts (and must stay offline-capable), so
  // it always keeps the bytes in its own JSON store.
  const bucket = isDemo() ? undefined : r2Uploads();
  const imgbbKey = isDemo() ? undefined : runtimeEnv().IMGBB_API_KEY;

  if (bucket) {
    try {
      await bucket.put(r2Key(workspaceId, id), bytes, {
        httpMetadata: { contentType: mime, cacheControl: 'private, max-age=31536000' },
      });
      return { storage: 'r2', path: '/api/images/' + id, url: placeholderUrl(id) };
    } catch (error) {
      problems.push('R2: ' + describe(error));
    }
  }
  if (imgbbKey) {
    try {
      const url = await uploadToImgbb(bytes, mime, `${kind}-${id}`);
      return { storage: 'imgbb', url };
    } catch (error) {
      problems.push('imgbb: ' + describe(error));
    }
  }
  if (bytes.length <= 1_400_000) {
    // D1 caps a row at 2 MB and base64 adds ~33%, hence the 1.4 MB budget.
    if (problems.length)
      console.warn('Image upload fell back to D1 storage:', problems.join(' | '));
    return {
      storage: 'd1',
      path: '/api/images/' + id,
      url: placeholderUrl(id),
      data: Buffer.from(bytes).toString('base64'),
    };
  }
  if (problems.length) console.error('Image upload failed on every backend:', problems.join(' | '));
  // Above the D1 budget and no object store accepted it: this is a size
  // problem, not a mystery outage, so say so.
  if (bytes.length > 1_400_000)
    throw new AppError(413, 'Rasm hajmi juda katta. Kichikroq rasm tanlang.', 'IMAGE_TOO_LARGE');
  throw new AppError(
    502,
    'Rasmni saqlab bo‘lmadi. Birozdan so‘ng qayta urinib ko‘ring.',
    'UPLOAD_FAILED',
  );
}

export interface ImageBytes {
  bytes: Uint8Array;
  mime: string;
}

/**
 * Read the bytes behind an upload row, using the recorded storage kind and
 * falling back for rows written before that column existed.
 */
export async function readUploadImage(upload: Upload): Promise<ImageBytes | null> {
  const stored = upload.data ?? upload.demoData;
  if (stored) {
    const bytes = new Uint8Array(Buffer.from(stored, 'base64'));
    const mime = sniffImage(bytes);
    return mime ? { bytes, mime } : null;
  }
  const wantsR2 = upload.storage === 'r2' || (!upload.storage && !!upload.path);
  if (wantsR2) {
    const object = await r2Uploads()?.get(r2Key(upload.workspaceId, upload.id));
    if (object) {
      const bytes = new Uint8Array(await object.arrayBuffer());
      const mime = sniffImage(bytes);
      if (mime) return { bytes, mime };
    }
    // Rows written by 1.5 before the `storage` column existed may still hold
    // a real imgbb URL, so fall through instead of giving up here.
  }
  if (isPlaceholderUrl(upload.url)) return null;
  if (!safeImgbbUrl(upload.url)) return null;
  const remote = await fetch(upload.url, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!remote.ok) return null;
  const bytes = await readBounded(remote, 5 * 1024 * 1024);
  const mime = sniffImage(bytes);
  return mime ? { bytes, mime } : null;
}
