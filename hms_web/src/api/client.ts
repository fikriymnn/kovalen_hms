/**
 * Klien REST bertipe (dari OpenAPI hms_api) + sesi.
 *  - Access token disimpan di memori saja; refresh token ada di cookie httpOnly (X-Auth-Mode: cookie).
 *  - Header X-Property-Id dan Accept-Language dipasang otomatis.
 *  - 401 → refresh sekali (single-flight) lalu ulangi permintaan; gagal → sesi berakhir.
 */
import createClient, { type Middleware } from 'openapi-fetch';
import i18n from '../i18n';
import type { components, paths } from './schema';

export type Schemas = components['schemas'];

let accessToken: string | null = null;
let propertyId: string | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let refreshing: Promise<boolean> | null = null;
const tokenListeners = new Set<(token: string | null) => void>();
let onExpired: () => void = () => undefined;

export const session = {
  token: () => accessToken,
  setProperty: (id: string | null) => {
    propertyId = id;
  },
  propertyId: () => propertyId,
  onToken: (fn: (token: string | null) => void) => {
    tokenListeners.add(fn);
    return () => tokenListeners.delete(fn);
  },
  onExpired: (fn: () => void) => {
    onExpired = fn;
  },
};

/** Simpan access token dan jadwalkan refresh 60 detik sebelum habis. */
export function setAccessToken(token: string | null, expiresInSeconds?: number): void {
  accessToken = token;
  clearTimeout(refreshTimer);
  if (token && expiresInSeconds) {
    refreshTimer = setTimeout(() => void refreshSession(), Math.max(10, expiresInSeconds - 60) * 1000);
  }
  for (const fn of tokenListeners) fn(token);
}

/** Tukar cookie refresh token dengan access token baru. Satu permintaan untuk banyak pemanggil bersamaan. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Auth-Mode': 'cookie', 'Accept-Language': i18n.language },
        body: '{}',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        setAccessToken(null);
        return false;
      }
      const body = (await res.json()) as { accessToken: string; accessTokenExpiresIn: number };
      setAccessToken(body.accessToken, body.accessTokenExpiresIn);
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

const retries = new WeakMap<Request, Request>();

const sessionMiddleware: Middleware = {
  onRequest({ request }) {
    if (accessToken) request.headers.set('Authorization', `Bearer ${accessToken}`);
    if (propertyId && !request.headers.has('X-Property-Id')) request.headers.set('X-Property-Id', propertyId);
    request.headers.set('Accept-Language', i18n.language);
    request.headers.set('X-Auth-Mode', 'cookie');
    if (!new URL(request.url).pathname.startsWith('/api/v1/auth/')) retries.set(request, request.clone());
    return request;
  },
  async onResponse({ request, response }) {
    const retry = retries.get(request);
    if (response.status !== 401 || !retry) return response;
    retries.delete(request);
    if (!(await refreshSession())) {
      onExpired();
      return response;
    }
    retry.headers.set('Authorization', `Bearer ${accessToken}`);
    return fetch(retry);
  },
};

export const api = createClient<paths>({ baseUrl: '/', credentials: 'same-origin' });
api.use(sessionMiddleware);

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

type ErrorBody = { error?: { code?: string; message?: string; details?: unknown } };

/** Ambil data dari hasil openapi-fetch, atau lempar ApiError dengan pesan dari server (sudah sesuai bahasa). */
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.error !== undefined || !result.response.ok) {
    const e = (result.error as ErrorBody | undefined)?.error;
    throw new ApiError(result.response.status, e?.code ?? 'UNKNOWN', e?.message ?? i18n.t('errors.generic'), e?.details);
  }
  return result.data as T;
}

export const isApiError = (e: unknown, code?: string): e is ApiError => e instanceof ApiError && (!code || e.code === code);
