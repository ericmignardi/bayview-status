import {
  buildIncidentMessage,
  buildTestMessage,
  decryptSecret,
  deliverWithRetry,
  sendDiscordWebhook,
  type DeliveryResult,
  type FetchLike,
} from '@bayview/core';
import type { NotificationEvent } from '@bayview/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { AlertRequest } from './incidentService.js';

// Sends incident alerts to every enabled Discord channel (US-10) and records each attempt in
// NotificationLog. Called after the incident's transaction has committed, and never awaited
// on the hot path: send() returns at once, a failure is retried once after 30 s, and
// nothing here throws back into a check or an API request.

/** The part of a pino / Fastify logger the dispatcher uses. Never pass it secrets. */
export interface DispatchLog {
  warn(obj: object, msg: string): void;
}

export interface DispatcherOptions {
  prisma: PrismaClient;
  encryptionKey: Buffer;
  /** Links in alerts point at `${publicBaseUrl}/admin/incidents/<id>`. */
  publicBaseUrl: string;
  log: DispatchLog;
  /** Overrides for tests. */
  fetch?: FetchLike;
  retryDelayMs?: number;
  now?: () => Date;
}

export interface NotificationDispatcher {
  /** Queues alerts in the background. Returns immediately; never throws. */
  send(alerts: readonly AlertRequest[]): void;
  /** "Send test message": one attempt, awaited, logged as TEST. */
  sendTest(channelId: string): Promise<DeliveryResult | null>;
  /** Resolves when every queued delivery (including retries) has finished. For tests and
   *  graceful shutdown. */
  idle(): Promise<void>;
}

const DECRYPT_ERROR = 'Could not decrypt the saved webhook URL (was APP_ENCRYPTION_KEY changed?)';

export function createDispatcher(options: DispatcherOptions): NotificationDispatcher {
  const { prisma, encryptionKey, log } = options;
  const now = options.now ?? (() => new Date());
  const pending = new Set<Promise<unknown>>();
  const track = (p: Promise<unknown>) => {
    pending.add(p);
    void p.finally(() => pending.delete(p));
  };

  const decrypt = (enc: Uint8Array): string | null => {
    try {
      return decryptSecret(enc, encryptionKey);
    } catch {
      return null;
    }
  };

  const writeLog = async (entry: {
    channelId: string;
    incidentId: string | null;
    event: NotificationEvent;
    result: DeliveryResult;
  }) => {
    await prisma.notificationLog.create({
      data: {
        channelId: entry.channelId,
        incidentId: entry.incidentId,
        event: entry.event,
        ok: entry.result.ok,
        error: entry.result.error,
        sentAt: now(),
      },
    });
    if (!entry.result.ok) {
      // Channel id and reason only: the URL (with its token) is never logged.
      log.warn(
        { channelId: entry.channelId, incidentId: entry.incidentId, error: entry.result.error },
        'notification delivery failed',
      );
    }
  };

  const deliverAlert = async (alert: AlertRequest) => {
    const [incident, channels] = await Promise.all([
      prisma.incident.findUnique({
        where: { id: alert.incidentId },
        select: {
          title: true,
          impact: true,
          services: { select: { service: { select: { name: true } } } },
        },
      }),
      prisma.notificationChannel.findMany({ where: { enabled: true, type: 'DISCORD' } }),
    ]);
    if (!incident || channels.length === 0) return;

    const payload = buildIncidentMessage({
      event: alert.event,
      incident: { title: incident.title, status: alert.status, impact: incident.impact },
      services: incident.services.map((s) => s.service.name).sort(),
      message: alert.message,
      link: incidentLink(options.publicBaseUrl, alert.incidentId),
      at: now(),
    });

    await Promise.all(
      channels.map((channel) => {
        const url = decrypt(channel.webhookUrlEnc);
        const logAttempt = (result: DeliveryResult) =>
          writeLog({
            channelId: channel.id,
            incidentId: alert.incidentId,
            event: alert.event,
            result,
          });
        if (!url) return logAttempt({ ok: false, error: DECRYPT_ERROR });
        return deliverWithRetry(
          () => sendDiscordWebhook(url, payload, options.fetch ? { fetch: options.fetch } : {}),
          {
            onAttempt: logAttempt,
            ...(options.retryDelayMs !== undefined ? { delayMs: options.retryDelayMs } : {}),
          },
        );
      }),
    );
  };

  return {
    send(alerts) {
      for (const alert of alerts) {
        track(
          deliverAlert(alert).catch((err: unknown) => {
            log.warn(
              { incidentId: alert.incidentId, err: err instanceof Error ? err.name : 'unknown' },
              'could not prepare notification',
            );
          }),
        );
      }
    },

    async sendTest(channelId) {
      const channel = await prisma.notificationChannel.findUnique({ where: { id: channelId } });
      if (!channel) return null;
      const url = decrypt(channel.webhookUrlEnc);
      const result: DeliveryResult = url
        ? await sendDiscordWebhook(
            url,
            buildTestMessage(channel.name, now()),
            options.fetch ? { fetch: options.fetch } : {},
          )
        : { ok: false, error: DECRYPT_ERROR };
      await writeLog({ channelId, incidentId: null, event: 'TEST', result });
      return result;
    },

    async idle() {
      while (pending.size > 0) await Promise.allSettled([...pending]);
    },
  };
}

/** The staff incident page. */
export function incidentLink(publicBaseUrl: string, incidentId: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/admin/incidents/${incidentId}`;
}
