import 'server-only';
import { AppError } from '../errors';
import { isPrivateOrLocalHost } from '../oauth';
import { readBounded } from '../security';
import { sniffImage } from '../imgbb';

/**
 * ChatGPT file parameters (`_meta["openai/fileParams"]`, OpenAI Apps SDK):
 * each file arrives as `{ download_url, file_id, mime_type?, file_name? }`.
 * The download URL is a temporary bearer URL from the host — fetch it
 * server-side, validate it like any untrusted URL, and never store or log it.
 */
export interface ChatFileParam {
  download_url: string;
  file_id: string;
  mime_type?: string;
  file_name?: string;
}

export const MAX_CHAT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_ID_LENGTH = 200;

/** SSRF guard for host-supplied download URLs (same rules as CIMD fetching). */
export function assertSafeFileUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError(400, 'The file URL is not a valid URL.', 'INVALID_FILE_URL');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== '443') ||
    isPrivateOrLocalHost(url.hostname)
  )
    throw new AppError(
      400,
      'The file URL was refused: only public https addresses are allowed.',
      'INVALID_FILE_URL',
    );
  return url;
}

export async function downloadChatFile(
  file: ChatFileParam,
): Promise<{ bytes: Uint8Array; mime: string }> {
  if (
    !file?.file_id ||
    file.file_id.length > MAX_FILE_ID_LENGTH ||
    /[\s\u0000-\u001f]/.test(file.file_id)
  )
    throw new AppError(400, 'The file id is not valid.', 'INVALID_INPUT');
  const url = assertSafeFileUrl(file.download_url);
  let response: Response;
  try {
    // Redirects are refused: a short-lived host URL must not bounce the
    // Worker to an arbitrary internal address.
    response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new AppError(
      502,
      'The file could not be downloaded. Please try again.',
      'FILE_DOWNLOAD_FAILED',
    );
  }
  if (!response.ok)
    throw new AppError(
      502,
      'The file could not be downloaded. Please try again.',
      'FILE_DOWNLOAD_FAILED',
    );
  const bytes = await readBounded(response, MAX_CHAT_FILE_BYTES);
  assertApp(bytes.length > 0, 'The file is empty.');
  const mime = sniffImage(bytes);
  assertApp(!!mime, 'Only JPEG, PNG or WebP images are accepted.');
  if (file.mime_type && file.mime_type !== mime)
    throw new AppError(
      415,
      'The declared file type does not match its content.',
      'INVALID_FILE_TYPE',
    );
  return { bytes, mime: mime! };
}

function assertApp(condition: boolean, message: string) {
  if (!condition) throw new AppError(400, message, 'INVALID_INPUT');
}
