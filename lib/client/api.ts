export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public fields?: { path: string; message: string }[],
  ) {
    super(message);
  }
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData))
    headers.set('Content-Type', 'application/json');
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 20000);
  const abort = () => controller.abort();
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(path, {
      ...options,
      headers,
      signal: controller.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!(response.headers.get('content-type') ?? '').includes('json')) {
      throw new ApiError(
        'Server yoki sandbox ulanishi bloklandi. Jonli previewni alohida brauzer oynasida oching va qayta urinib ko‘ring.',
        response.status,
        'NON_JSON_RESPONSE',
      );
    }
    const result = await response.json();
    if (!response.ok)
      throw new ApiError(
        result.error ?? 'So‘rov bajarilmadi',
        response.status,
        result.code,
        result.fields,
      );
    return result;
  } catch (error) {
    if (timedOut)
      throw new ApiError(
        'Ulanish vaqti tugadi. Internetni tekshiring va qayta urinib ko‘ring.',
        408,
        'TIMEOUT',
      );
    if (error instanceof TypeError)
      throw new ApiError(
        'Server bilan aloqa yo‘q. Ulanishni tekshiring va qayta urinib ko‘ring.',
        0,
        'NETWORK_ERROR',
      );
    throw error;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Xatolik yuz berdi';
}
