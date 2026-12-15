import { z } from 'zod';
import { pageInfoSchema, pageQuerySchema } from './api.js';
import { notificationChannelTypeSchema, notificationEventSchema } from './enums.js';

// Notification channels (US-10). MVP: Discord webhooks only.

/** Hosts a Discord webhook URL may point at. Anything else is refused, so a saved
 *  "webhook" can't make the server send requests to internal hosts. */
export const DISCORD_WEBHOOK_HOSTS = [
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
] as const;

/**
 * A Discord webhook URL: https://discord.com/api/webhooks/<id>/<token>. The token makes it
 * a secret: it is encrypted at rest, never returned, and never logged. Named `webhookUrl`
 * so log redaction covers it.
 */
export const discordWebhookUrlSchema = z
  .string()
  .trim()
  .max(500, { message: 'Use 500 characters or fewer' })
  .refine(isDiscordWebhookUrl, {
    message: 'Paste a Discord webhook URL (https://discord.com/api/webhooks/…)',
  });

function isDiscordWebhookUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    (DISCORD_WEBHOOK_HOSTS as readonly string[]).includes(url.hostname) &&
    /^\/api\/(v\d+\/)?webhooks\/\d+\/[\w-]+\/?$/.test(url.pathname)
  );
}

const channelNameSchema = z
  .string()
  .trim()
  .min(1, { message: 'Enter a name' })
  .max(80, { message: 'Use 80 characters or fewer' });

/** POST /api/notifications/channels */
export const createChannelRequestSchema = z.object({
  name: channelNameSchema,
  webhookUrl: discordWebhookUrlSchema,
  enabled: z.boolean().default(true),
});
export type CreateChannelRequest = z.input<typeof createChannelRequestSchema>;

/** PUT /api/notifications/channels/:id. A blank or missing webhookUrl keeps the saved one. */
export const updateChannelRequestSchema = z.object({
  name: channelNameSchema,
  webhookUrl: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    discordWebhookUrlSchema.optional(),
  ),
  enabled: z.boolean(),
});
export type UpdateChannelRequest = z.input<typeof updateChannelRequestSchema>;

/** A channel as admins see it: never the webhook URL, only that one is saved. */
export const channelDtoSchema = z.object({
  id: z.uuid(),
  type: notificationChannelTypeSchema,
  name: z.string(),
  enabled: z.boolean(),
  createdAt: z.iso.datetime(),
  /** The latest delivery attempt, if any. */
  lastDelivery: z.object({ ok: z.boolean(), sentAt: z.iso.datetime() }).nullable(),
});
export type ChannelDto = z.infer<typeof channelDtoSchema>;

export const channelListResponseSchema = z.object({ channels: z.array(channelDtoSchema) });
export type ChannelListResponse = z.infer<typeof channelListResponseSchema>;
export const channelResponseSchema = z.object({ channel: channelDtoSchema });
export type ChannelResponse = z.infer<typeof channelResponseSchema>;

/** POST /api/notifications/channels/:id/test */
export const testChannelResponseSchema = z.object({
  ok: z.boolean(),
  /** Short reason, e.g. "Discord replied HTTP 404". Never contains the URL. */
  error: z.string().nullable(),
});
export type TestChannelResponse = z.infer<typeof testChannelResponseSchema>;

/** GET /api/notifications/log?page=&pageSize= (newest first). */
export const notificationLogQuerySchema = pageQuerySchema;

export const notificationLogEntrySchema = z.object({
  id: z.uuid(),
  sentAt: z.iso.datetime(),
  event: notificationEventSchema,
  ok: z.boolean(),
  error: z.string().nullable(),
  channel: z.object({ id: z.uuid(), name: z.string() }),
  incident: z.object({ id: z.uuid(), title: z.string() }).nullable(),
});
export type NotificationLogEntry = z.infer<typeof notificationLogEntrySchema>;

export const notificationLogResponseSchema = pageInfoSchema.extend({
  entries: z.array(notificationLogEntrySchema),
});
export type NotificationLogResponse = z.infer<typeof notificationLogResponseSchema>;
