import CookieManager from '@react-native-cookies/cookies';
import Constants from 'expo-constants';
import type { Bootstrap } from './types';

/** Deployed web origin. Override per build via `extra.apiBaseUrl` in app.json. */
export const API_BASE_URL: string =
  Constants.expoConfig?.extra?.apiBaseUrl ?? 'https://xolt.uz';

/**
 * Marker the API origin gate uses to recognise this app: React Native sends
 * no Origin header, so without it every mutation was rejected with
 * 'So‘rov manbasi topilmadi'. Must match USTA_APP_HEADER in
 * lib/security-policy.ts. Sent on login, apiJson and the fill stream.
 */
export const APP_HEADERS: Record<string, string> = { 'X-Usta-App': '1' };

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function assertOk(response: Response): Promise<unknown> {
  const payload = (await response.json().catch(() => null)) as {
    error?: string;
    code?: string;
  } | null;
  if (!response.ok) {
    throw new ApiError(payload?.error ?? 'So‘rov bajarilmadi', response.status, payload?.code);
  }
  return payload;
}

/**
 * The backend authenticates with the same session cookie as the web app.
 * React Native's fetch does not persist cookies across requests, so the
 * login cookie is stored explicitly and replayed on every call.
 */
export async function login(phone: string, password: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...APP_HEADERS },
    body: JSON.stringify({ phone, password }),
  });
  await assertOk(response);
  const cookies = await response.headers.getSetCookie?.();
  if (cookies?.length) {
    for (const cookie of cookies) {
      const [pair] = cookie.split(';');
      const separator = pair.indexOf('=');
      if (separator > 0) {
        await CookieManager.set(API_BASE_URL, {
          name: pair.slice(0, separator).trim(),
          value: pair.slice(separator + 1).trim(),
          path: '/',
        });
      }
    }
  }
}

export async function authHeaders(): Promise<Record<string, string>> {
  const cookies = await CookieManager.get(API_BASE_URL);
  const header = Object.entries(cookies ?? {})
    .map(([name, cookie]) => `${name}=${cookie.value}`)
    .join('; ');
  return header ? { Cookie: header } : {};
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...APP_HEADERS,
      ...(await authHeaders()),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  return (await assertOk(response)) as T;
}

/** Initial signed-in payload: user, workspace settings, summary, lists. */
export async function fetchBootstrap(): Promise<Bootstrap> {
  return apiJson<Bootstrap>('/api/bootstrap');
}

/** Ends the session server-side, then drops the locally stored cookie. */
export async function logout(): Promise<void> {
  try {
    await fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: { ...APP_HEADERS, ...(await authHeaders()) },
    });
  } catch {
    /* Offline logout still clears the local session below. */
  }
  await CookieManager.clearAll().catch(() => {});
}

/** Uploads a picked photo (multipart `image` + `kind`), returns its id. */
export async function uploadImage(
  uri: string,
  kind: 'equipment' | 'receipt' | 'avatar',
): Promise<{ id: string }> {
  const form = new FormData();
  form.append('image', { uri, name: 'photo.jpg', type: 'image/jpeg' } as unknown as Blob);
  form.append('kind', kind);
  const response = await fetch(`${API_BASE_URL}/api/uploads`, {
    method: 'POST',
    headers: { ...APP_HEADERS, ...(await authHeaders()) },
    body: form,
  });
  return (await assertOk(response)) as { id: string };
}

/** Absolute URL for a server-relative upload path (`/api/images/...`). */
export function absoluteUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  return url.startsWith('http') ? url : `${API_BASE_URL}${url}`;
}
