import { CSRF_HEADER, CSRF_HEADER_VALUE, apiErrorSchema, type ApiErrorCode } from '@bayview/shared';
import type { z } from 'zod';

/** A failed API call, carrying the server's error code and per-field messages. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly fields: Record<string, string[]> = {},
    /** Seconds from the Retry-After header (rate limits). */
    readonly retryAfterSec: number | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  const retryAfter = Number(res.headers.get('retry-after'));
  const retryAfterSec = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null;
  const parsed = apiErrorSchema.safeParse(await res.json().catch(() => null));
  if (parsed.success) {
    const { code, message, fields } = parsed.data.error;
    return new ApiError(res.status, code, message, fields, retryAfterSec);
  }
  return new ApiError(res.status, 'INTERNAL', `Unexpected response (HTTP ${res.status})`);
}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json' };
  // The CSRF guard needs this header on every state-changing request.
  if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await toApiError(res);
  return res;
}

/** Every response is checked against its shared Zod schema before the UI sees it. */
async function json<S extends z.ZodType>(res: Response, schema: S): Promise<z.infer<S>> {
  return schema.parse(await res.json());
}

export const api = {
  get: async <S extends z.ZodType>(path: string, schema: S) =>
    json(await send('GET', path), schema),
  post: async <S extends z.ZodType>(path: string, body: unknown, schema: S) =>
    json(await send('POST', path, body), schema),
  put: async <S extends z.ZodType>(path: string, body: unknown, schema: S) =>
    json(await send('PUT', path, body), schema),
  /** DELETE; answers 204 No Content. Some deletes need a body (e.g. a typed confirmation). */
  del: async (path: string, body?: unknown): Promise<void> => {
    await send('DELETE', path, body);
  },
  /** For endpoints that answer 204 No Content. */
  postNoContent: async (path: string, body?: unknown): Promise<void> => {
    await send('POST', path, body);
  },
};

export const isApiError = (err: unknown, status?: number): err is ApiError =>
  err instanceof ApiError && (status === undefined || err.status === status);
