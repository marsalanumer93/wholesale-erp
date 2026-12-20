'use client';
/**
 * Thin REST client for the NestJS API. Access token lives in memory + localStorage,
 * refresh token in localStorage; a 401 triggers one rotating refresh, shared by
 * concurrent callers, then the request is retried once.
 */
export const API_BASE = '/api/v1';
const ACCESS = 'wh.access';
const REFRESH = 'wh.refresh';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) { super(message); }
}

export const tokens = {
  get access() { return typeof window === 'undefined' ? null : localStorage.getItem(ACCESS); },
  get refresh() { return typeof window === 'undefined' ? null : localStorage.getItem(REFRESH); },
  set(a: string, r: string) { localStorage.setItem(ACCESS, a); localStorage.setItem(REFRESH, r); },
  clear() { localStorage.removeItem(ACCESS); localStorage.removeItem(REFRESH); },
};

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const rt = tokens.refresh;
  if (!rt) return false;
  refreshing ??= (async () => {
    try {
      const r = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }) });
      if (!r.ok) { tokens.clear(); return false; }
      const j = await r.json();
      tokens.set(j.accessToken, j.refreshToken);
      return true;
    } catch { return false; } finally { setTimeout(() => (refreshing = null), 0); }
  })();
  return refreshing;
}

async function raw(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers);
  const at = tokens.access;
  if (at) headers.set('authorization', `Bearer ${at}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const res = await fetch(path.startsWith('http') ? path : `${API_BASE}${path}`, { ...init, headers });
  if (res.status === 401 && retry && tokens.refresh && !path.startsWith('/auth/')) {
    if (await refresh()) return raw(path, init, false);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('wh:logout'));
  }
  return res;
}

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const body = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : undefined;
  if (!res.ok) {
    const msg = Array.isArray(body?.message) ? body.message.join('; ') : body?.message ?? res.statusText;
    throw new ApiError(res.status, msg, body?.code, body?.details);
  }
  return body as T;
}

export const api = {
  get: <T = any>(path: string) => raw(path).then((r) => parse<T>(r)),
  post: <T = any>(path: string, body?: unknown) => raw(path, { method: 'POST', body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) }).then((r) => parse<T>(r)),
  patch: <T = any>(path: string, body?: unknown) => raw(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }).then((r) => parse<T>(r)),
  del: <T = any>(path: string) => raw(path, { method: 'DELETE' }).then((r) => parse<T>(r)),
  /** Authenticated file download (PDF/XLSX/CSV) via blob. */
  async download(path: string, filename?: string) {
    const res = await raw(path);
    if (!res.ok) await parse(res);
    const blob = await res.blob();
    const name = filename ?? res.headers.get('content-disposition')?.match(/filename="?([^"]+)"?/)?.[1] ?? path.split('/').pop() ?? 'download';
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  /** Opens an authenticated PDF in a new tab. */
  async openPdf(path: string) {
    const w = window.open('', '_blank');
    const res = await raw(path);
    if (!res.ok) { w?.close(); await parse(res); }
    const url = URL.createObjectURL(await res.blob());
    if (w) w.location.href = url; else window.location.href = url;
  },
};

/** Build a query string from an object, dropping empty values. */
export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const fetcher = (path: string) => api.get(path);
