/**
 * Client-side fetch helpers (U-02). Every read and mutation goes through these so
 * an error body is never mistaken for data and a failed request always throws.
 */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function errorFrom(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => ({}));
  const msg = typeof body?.error === 'string' ? body.error : `Request failed (${res.status})`;
  return new ApiError(msg, res.status);
}

/** fetch + JSON. Throws ApiError on !res.ok (and on network failure, a TypeError). */
export async function fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()) as T;
}

/** Send JSON with a method (POST/PATCH/DELETE/PUT) and return the parsed response. */
export function sendJson<T = unknown>(url: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', body?: unknown): Promise<T> {
  return fetchJson<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Message safe to show a user for anything fetchJson can throw. */
export function errorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof TypeError) return 'Network error. Check your connection and try again.';
  return fallback;
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 403);
}
