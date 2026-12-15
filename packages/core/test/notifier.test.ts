import { describe, expect, it, vi } from 'vitest';
import { buildTestMessage } from '../src/notify/discord.js';
import {
  deliverWithRetry,
  sendDiscordWebhook,
  type DeliveryResult,
  type FetchLike,
} from '../src/notify/notifier.js';

const URL_WITH_TOKEN = 'https://discord.com/api/webhooks/123/SECRET-TOKEN';
const payload = buildTestMessage('alerts', new Date('2026-12-15T14:00:00Z'));

describe('sendDiscordWebhook', () => {
  it('POSTs the JSON payload to the webhook', async () => {
    const fetch = vi.fn<FetchLike>().mockResolvedValue({ ok: true, status: 204 });
    await expect(sendDiscordWebhook(URL_WITH_TOKEN, payload, { fetch })).resolves.toEqual({
      ok: true,
      error: null,
    });
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(URL_WITH_TOKEN);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(init?.body ?? '')).toEqual(payload);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [404, 'Discord replied HTTP 404 (webhook deleted or wrong URL?)'],
    [429, 'Discord replied HTTP 429 (rate limited)'],
    [500, 'Discord replied HTTP 500'],
  ])('reports HTTP %i without throwing', async (status, error) => {
    const fetch: FetchLike = () => Promise.resolve({ ok: false, status });
    await expect(sendDiscordWebhook(URL_WITH_TOKEN, payload, { fetch })).resolves.toEqual({
      ok: false,
      error,
    });
  });

  it('reports a network error by code, never by message (which may hold the URL)', async () => {
    const fetch: FetchLike = () =>
      Promise.reject(
        new TypeError(`fetch failed for ${URL_WITH_TOKEN}`, {
          cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${URL_WITH_TOKEN}`), {
            code: 'ENOTFOUND',
          }),
        }),
      );
    const result = await sendDiscordWebhook(URL_WITH_TOKEN, payload, { fetch });
    expect(result).toEqual({ ok: false, error: 'Could not reach Discord (ENOTFOUND)' });
    expect(JSON.stringify(result)).not.toContain('SECRET-TOKEN');
  });

  it('reports a non-Error rejection generically', async () => {
    const fetch: FetchLike = () => Promise.reject(new Error('boom'));
    expect(await sendDiscordWebhook(URL_WITH_TOKEN, payload, { fetch })).toEqual({
      ok: false,
      error: 'Could not reach Discord',
    });
  });

  it('times out', async () => {
    const fetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(init.signal.reason as Error); // AbortSignal.timeout's reason is a DOMException (an Error)
        });
      });
    expect(await sendDiscordWebhook(URL_WITH_TOKEN, payload, { fetch, timeoutMs: 20 })).toEqual({
      ok: false,
      error: 'Timed out after 20 ms',
    });
  });
});

describe('deliverWithRetry', () => {
  const ok: DeliveryResult = { ok: true, error: null };
  const failed: DeliveryResult = { ok: false, error: 'Discord replied HTTP 500' };

  it('sends once when the first attempt works', async () => {
    const attempt = vi.fn().mockResolvedValue(ok);
    const sleep = vi.fn().mockResolvedValue(undefined);
    const onAttempt = vi.fn();
    expect(await deliverWithRetry(attempt, { sleep, onAttempt })).toEqual(ok);
    expect(attempt).toHaveBeenCalledOnce();
    expect(sleep).not.toHaveBeenCalled();
    expect(onAttempt).toHaveBeenCalledWith(ok, 1);
  });

  it('retries once after 30 s and logs both attempts', async () => {
    const attempt = vi.fn().mockResolvedValueOnce(failed).mockResolvedValueOnce(ok);
    const sleep = vi.fn().mockResolvedValue(undefined);
    const onAttempt = vi.fn();
    expect(await deliverWithRetry(attempt, { sleep, onAttempt })).toEqual(ok);
    expect(sleep).toHaveBeenCalledWith(30_000);
    expect(onAttempt.mock.calls).toEqual([
      [failed, 1],
      [ok, 2],
    ]);
  });

  it('gives up after the second failure', async () => {
    const attempt = vi.fn().mockResolvedValue(failed);
    const result = await deliverWithRetry(attempt, { sleep: () => Promise.resolve() });
    expect(result).toEqual(failed);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('never rejects, even if the attempt or the logging throws', async () => {
    const attempt = vi.fn().mockRejectedValue(new Error('bug'));
    const onAttempt = vi.fn().mockRejectedValue(new Error('db down'));
    await expect(
      deliverWithRetry(attempt, { sleep: () => Promise.resolve(), onAttempt }),
    ).resolves.toEqual({ ok: false, error: 'Unexpected error while sending' });
    expect(onAttempt).toHaveBeenCalledTimes(2);
  });

  it('waits with a real timer by default', async () => {
    vi.useFakeTimers();
    try {
      const attempt = vi.fn().mockResolvedValueOnce(failed).mockResolvedValueOnce(ok);
      const done = deliverWithRetry(attempt, { delayMs: 1000 });
      await vi.advanceTimersByTimeAsync(999);
      expect(attempt).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(await done).toEqual(ok);
    } finally {
      vi.useRealTimers();
    }
  });
});
