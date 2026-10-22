import axios from 'axios';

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

/**
 * Single axios instance for every same-origin API call. `validateStatus`
 * accepts every status so HTTP errors can be mapped onto ApiError below
 * with the server's own message/code/fields, instead of axios' generic one.
 * Exported so tests can stub `apiClient.defaults.adapter`.
 */
export const apiClient = axios.create({
  timeout: 20000,
  withCredentials: true,
  validateStatus: () => true,
});

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  new Headers(options.headers).forEach((value, key) => {
    headers[key] = value;
  });
  // Same contract as the previous fetch helper: API responses are never
  // served from the browser HTTP cache. Client-side reuse is SWR's job.
  if (!headers['cache-control']) headers['Cache-Control'] = 'no-store';
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (options.body && !isForm && !headers['content-type'])
    headers['Content-Type'] = 'application/json';
  try {
    const response = await apiClient.request({
      url: path,
      method: (options.method ?? 'GET').toUpperCase(),
      data: options.body ?? undefined,
      headers,
      signal: options.signal ?? undefined,
    });
    if (!String(response.headers['content-type'] ?? '').includes('json')) {
      throw new ApiError(
        'Server yoki sandbox ulanishi bloklandi. Jonli previewni alohida brauzer oynasida oching va qayta urinib ko‘ring.',
        response.status,
        'NON_JSON_RESPONSE',
      );
    }
    const result = response.data;
    if (response.status >= 400)
      throw new ApiError(
        result?.error ?? 'So‘rov bajarilmadi',
        response.status,
        result?.code,
        result?.fields,
      );
    return result as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (axios.isAxiosError(error)) {
      // Caller-initiated abort: keep the DOM 'AbortError' name components
      // check for, instead of surfacing axios' ERR_CANCELED.
      if (error.code === 'ERR_CANCELED') throw new DOMException('Aborted', 'AbortError');
      if (error.code === 'ECONNABORTED')
        throw new ApiError(
          'Ulanish vaqti tugadi. Internetni tekshiring va qayta urinib ko‘ring.',
          408,
          'TIMEOUT',
        );
      if (!error.response)
        throw new ApiError(
          'Server bilan aloqa yo‘q. Ulanishni tekshiring va qayta urinib ko‘ring.',
          0,
          'NETWORK_ERROR',
        );
    }
    throw error;
  }
}

/** SWR fetcher: cache keys are plain API paths, fetched through `api`. */
export const fetcher = <T>(path: string): Promise<T> => api<T>(path);

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Xatolik yuz berdi';
}
