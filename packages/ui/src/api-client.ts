/**
 * Browser API client. All calls go to the same origin (/api/*, proxied to the API), so session
 * cookies are sent automatically. Errors keep the server's error code so UIs can map them to copy.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiFetch<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...rest,
    headers: {
      Accept: 'application/json',
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });

  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => null)) as
    | { error?: { code?: string; message?: string; details?: Record<string, unknown> } }
    | null;

  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') window.location.assign('/login');
    const error = body?.error;
    throw new ApiError(response.status, error?.code ?? 'HTTP_ERROR', error?.message ?? response.statusText, error?.details);
  }
  return body as T;
}

/** Uploads a file straight to storage using a signed URL ticket from the API. */
export async function uploadToSignedUrl(
  ticket: { url: string; method: string; headers: Record<string, string> },
  file: Blob,
): Promise<void> {
  const response = await fetch(ticket.url, { method: ticket.method, headers: ticket.headers, body: file });
  if (!response.ok) throw new ApiError(response.status, 'UPLOAD_FAILED', 'Upload failed');
}
