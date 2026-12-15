import type { DiscordWebhookPayload } from './discord.js';

// Sending to a Discord webhook (US-10). The rule here: delivery never throws and never
// blocks a check or an incident. Every outcome is a DeliveryResult that the caller logs in
// NotificationLog. The webhook URL contains a token, so it never appears in an error.

export interface DeliveryResult {
  ok: boolean;
  /** Short reason, e.g. "Discord replied HTTP 404"; null when ok. */
  error: string | null;
}

/** The part of `fetch` the notifier uses (tests pass a fake). */
export type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number }>;

export interface SendOptions {
  fetch?: FetchLike;
  /** Default 10 s, well inside the PRD's "alert within 15 s". */
  timeoutMs?: number;
}

export const DISCORD_TIMEOUT_MS = 10_000;

/** POSTs one message. Resolves with ok/error; never rejects. */
export async function sendDiscordWebhook(
  webhookUrl: string,
  payload: DiscordWebhookPayload,
  options: SendOptions = {},
): Promise<DeliveryResult> {
  const doFetch: FetchLike = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DISCORD_TIMEOUT_MS;
  try {
    const res = await doFetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok ? { ok: true, error: null } : { ok: false, error: httpError(res.status) };
  } catch (err) {
    return { ok: false, error: networkError(err, timeoutMs) };
  }
}

function httpError(status: number): string {
  const hint =
    status === 401 || status === 404
      ? ' (webhook deleted or wrong URL?)'
      : status === 429
        ? ' (rate limited)'
        : '';
  return `Discord replied HTTP ${status}${hint}`;
}

/**
 * Describes a network failure by its error name or code only. Messages from fetch can
 * include the URL, so they are never copied.
 */
function networkError(err: unknown, timeoutMs: number): string {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return `Timed out after ${timeoutMs} ms`;
  }
  const code = errorCode(err);
  return code ? `Could not reach Discord (${code})` : 'Could not reach Discord';
}

function errorCode(err: unknown): string | null {
  // fetch wraps the socket error: TypeError("fetch failed") with cause { code: 'ENOTFOUND' }.
  for (let e: unknown = err, depth = 0; e && depth < 3; depth++) {
    if (
      typeof e === 'object' &&
      'code' in e &&
      typeof e.code === 'string' &&
      /^[A-Z_]+$/.test(e.code)
    ) {
      return e.code;
    }
    e = typeof e === 'object' && 'cause' in e ? e.cause : null;
  }
  return null;
}

export const RETRY_DELAY_MS = 30_000;

export interface RetryOptions {
  /** Called after each attempt (1 and, if needed, 2), to write NotificationLog. Must not throw;
   *  if it does, the error is swallowed so the retry still happens. */
  onAttempt?: (result: DeliveryResult, attempt: 1 | 2) => Promise<void> | void;
  /** Default 30 s (US-10). */
  delayMs?: number;
  /** Swappable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

/** Waits without keeping the process alive (the worker can still stop). */
const unrefSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref();
  });

/**
 * Runs `attempt`, and once more after `delayMs` if it failed (US-10: "retried once after
 * 30 s"). Resolves with the last result; never rejects. Callers don't await it on the hot
 * path, so a slow Discord never holds up a check or an API response.
 */
export async function deliverWithRetry(
  attempt: () => Promise<DeliveryResult>,
  options: RetryOptions = {},
): Promise<DeliveryResult> {
  const sleep = options.sleep ?? unrefSleep;
  const record = async (result: DeliveryResult, n: 1 | 2) => {
    try {
      await options.onAttempt?.(result, n);
    } catch {
      // Logging a delivery must never break delivery.
    }
  };
  const safeAttempt = async (): Promise<DeliveryResult> => {
    try {
      return await attempt();
    } catch {
      return { ok: false, error: 'Unexpected error while sending' };
    }
  };

  const first = await safeAttempt();
  await record(first, 1);
  if (first.ok) return first;

  await sleep(options.delayMs ?? RETRY_DELAY_MS);
  const second = await safeAttempt();
  await record(second, 2);
  return second;
}
