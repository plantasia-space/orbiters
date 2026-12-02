/**
 * @file src/api/httpClient.ts
 * @description Thin helpers for resolving the API base/version and issuing authenticated fetch calls.
 */
import { buildOfflineWriteResponse, isDemoReadOnly, isOfflineReadOnly, isWriteMethod } from '../offline/offlineMode';

declare global {
  interface Window {
    /** The API base index.html assigns (a `%…%` placeholder when unconfigured). */
    API_BASE?: string;
    /** The API version index.html assigns, the same way. */
    API_VERSION?: string;
  }
}

/** What `fetchJsonFromApi` takes besides the path. */
export interface ApiRequestOptions {
  method?: string;
  headers?: HeadersInit;
  /** A bearer token; `Bearer ` is added when missing. */
  authToken?: string | null;
  /** A string or FormData goes as it is; anything else as JSON. */
  body?: unknown;
  signal?: AbortSignal | null;
  credentials?: RequestCredentials;
  keepalive?: boolean;
}
// index.html assigns `window.API_BASE = "%VITE_API_BASE%"` for Vite to substitute at build time;
// with no env configured the literal `%…%` placeholder survives, and it must read as "unconfigured",
// not as a real base URL.
function readConfigValue(value: unknown): string | null {
  if (!value) return null;
  const str = String(value);
  return /^%.*%$/.test(str) ? null : str;
}

/**
 * Resolves the base URL for API calls by checking global/window configuration.
 */
export function resolveApiBase(): string | null {
  if (typeof window === 'undefined') return null;

  const rawBase =
    readConfigValue(window.API_BASE) ||
    (typeof import.meta !== 'undefined' && import.meta.env && readConfigValue(import.meta.env.VITE_API_BASE));

  if (!rawBase) {
    console.warn('[HTTP] API base URL missing.');
    return null;
  }

  const rawVersion =
    readConfigValue(window.API_VERSION) ||
    (typeof import.meta !== 'undefined' && import.meta.env && readConfigValue(import.meta.env.VITE_API_VERSION));

  const base = String(rawBase).replace(/\/$/, '');
  if (!rawVersion) return base;

  const version = String(rawVersion).replace(/^\/|\/$/g, '');
  // Avoid double-appending if already present
  return base.endsWith(`/${version}`) ? base : `${base}/${version}`;
}

/**
 * Builds a `Headers` instance ensuring the Authorization header is attached when needed.
 */
export function buildAuthHeaders(headers: HeadersInit = {}, authToken: string | null = null): Headers {
  const merged = new Headers(headers);
  if (authToken && !merged.has('Authorization')) {
    const tokenValue = authToken.startsWith('Bearer ') ? authToken : `Bearer ${authToken}`;
    merged.set('Authorization', tokenValue);
  }
  return merged;
}

/**
 * Issues a fetch request relative to the resolved API base (or absolute URL) and applies
 * JSON defaults plus auth headers.
 */
export async function fetchJsonFromApi(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const {
    method = 'GET',
    headers = {},
    authToken = null,
    body,
    signal,
    credentials = 'include',
    // Let a caller on an unload path ask the browser to finish the request after
    // the document is gone. Off unless asked for: `keepalive` caps the body at
    // 64KB and competes for a small per-origin budget, so it is a property of the
    // one or two calls that fire on the way out, not a default.
    keepalive = false,
  } = options;

  // The one door an offline session's writes are refused at. Before the base is resolved, because a
  // refusal is not a configuration problem and must read the same whether or not a base exists.
  // Reads are let through to fail on their own: most of them already tolerate it, and a read that
  // CAN be answered — by a cache, by a worker — should be.
  if (isOfflineReadOnly() && isWriteMethod(method)) {
    return buildOfflineWriteResponse();
  }
  // The editor demo's writes, at the same door (see `enterDemoReadOnly`).
  if (isDemoReadOnly() && isWriteMethod(method)) {
    return buildOfflineWriteResponse({ demo: true });
  }

  const base = resolveApiBase();
  if (!base) {
    throw new Error('API base URL not configured');
  }

  const isAbsolute = /^https?:\/\//i.test(path);
  const url = isAbsolute ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`;

  const mergedHeaders = buildAuthHeaders(headers, authToken);
  if (!mergedHeaders.has('Accept')) {
    mergedHeaders.set('Accept', 'application/json');
  }

  const fetchOptions: RequestInit = {
    method,
    headers: mergedHeaders,
    credentials,
    signal,
    ...(keepalive ? { keepalive: true } : {}),
  };

  if (body !== undefined && body !== null) {
    if (typeof body === 'string' || (body instanceof FormData)) {
      fetchOptions.body = body;
    } else {
      fetchOptions.body = JSON.stringify(body);
      if (!mergedHeaders.has('Content-Type')) {
        mergedHeaders.set('Content-Type', 'application/json');
      }
    }
  }

  return fetch(url, fetchOptions);
}
