import type { ApiErrorBody } from '@fieldops/shared';

const BASE = (import.meta.env.VITE_API_URL ?? '') + '/api/v1';

/** Error thrown for any non-2xx response. `fields` carries per-field validation messages. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Fired when the session can't be refreshed; the auth layer listens and sends the user to /login. */
export const SESSION_EXPIRED_EVENT = 'fo:session-expired';

/** Endpoints that must never trigger the refresh-and-retry loop. */
const NO_REFRESH = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/forgot-password', '/auth/reset-password'];

let refreshInFlight: Promise<boolean> | null = null;

/** One refresh at a time: concurrent 401s share the same refresh request. */
function refreshSession(): Promise<boolean> {
  refreshInFlight ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: Partial<ApiErrorBody> | undefined;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error (proxy down, etc.) */
  }
  const e = body?.error;
  if (e) return new ApiError(res.status, e.code, e.message, e.fields, e.requestId);
  if (res.status === 502 || res.status === 503 || res.status === 504) return new ApiError(res.status, 'UNAVAILABLE', 'The server is not reachable right now. Please try again in a moment.');
  return new ApiError(res.status, 'HTTP_ERROR', `Request failed (${res.status}).`);
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Don't announce an expired session (used by the initial /auth/me probe). */
  quietUnauthorized?: boolean;
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      credentials: 'include',
      headers: opts.body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
  }

  if (res.status === 401 && !retried && !NO_REFRESH.some((p) => path.startsWith(p))) {
    if (await refreshSession()) return apiRequest<T>(path, opts, true);
    if (!opts.quietUnauthorized) window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => apiRequest<T>(path, { signal }),
  post: <T>(path: string, body?: unknown) => apiRequest<T>(path, { method: 'POST', body }),
  put: <T>(path: string, body: unknown) => apiRequest<T>(path, { method: 'PUT', body }),
  patch: <T>(path: string, body: unknown) => apiRequest<T>(path, { method: 'PATCH', body }),
  delete: <T>(path: string) => apiRequest<T>(path, { method: 'DELETE' }),
};

/**
 * Downloads a file from the API (session cookie auth, one refresh-and-retry on 401)
 * and saves it under the server's Content-Disposition name.
 */
export async function downloadFile(path: string, fallbackName: string, retried = false): Promise<void> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { credentials: 'include' });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.status === 401 && !retried && (await refreshSession())) return downloadFile(path, fallbackName, true);
  if (!res.ok) throw await toApiError(res);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
