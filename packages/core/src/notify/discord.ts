import type { IncidentImpact, IncidentStatus } from '@bayview/shared';

// Discord webhook message bodies (US-10). Pure: builds JSON, sends nothing.
// https://discord.com/developers/docs/resources/webhook#execute-webhook

export interface DiscordEmbed {
  title: string;
  description: string;
  url?: string;
  color: number;
  fields: { name: string; value: string; inline?: boolean }[];
  timestamp: string;
  footer?: { text: string };
}

export interface DiscordWebhookPayload {
  username: string;
  /** Always empty: a message typed by a technician can't ping @everyone or anyone else. */
  allowed_mentions: { parse: [] };
  embeds: DiscordEmbed[];
}

/** Same colours as the web app's incident status badges (design: Components), so alerts match. */
export const DISCORD_STATUS_COLOURS: Record<IncidentStatus, number> = {
  INVESTIGATING: 0x1f5da8, // blue
  IDENTIFIED: 0x1f5da8, // blue
  MONITORING: 0xb57800, // amber
  RESOLVED: 0x2e9a5b, // green
};

export const STATUS_LABELS: Record<IncidentStatus, string> = {
  INVESTIGATING: 'Investigating',
  IDENTIFIED: 'Identified',
  MONITORING: 'Monitoring',
  RESOLVED: 'Resolved',
};

const IMPACT_LABELS: Record<IncidentImpact, string> = {
  MINOR: 'Minor (partial outage)',
  MAJOR: 'Major outage',
};

export type IncidentAlertEvent = 'OPENED' | 'UPDATED' | 'RESOLVED';

const EVENT_PREFIX: Record<IncidentAlertEvent, string> = {
  OPENED: 'Incident opened',
  UPDATED: 'Incident update',
  RESOLVED: 'Incident resolved',
};

export interface IncidentAlert {
  event: IncidentAlertEvent;
  incident: { title: string; status: IncidentStatus; impact: IncidentImpact };
  services: readonly string[];
  /** The public update's text (never an internal note or a raw check error). */
  message: string;
  /** Staff incident page, e.g. http://localhost:3000/admin/incidents/<id>. */
  link: string;
  at: Date;
}

const USERNAME = 'Bayview Status';

// Discord's limits: title 256, description 4096, field value 1024 characters.
const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** The message for an incident being opened, updated or resolved. */
export function buildIncidentMessage(alert: IncidentAlert): DiscordWebhookPayload {
  return {
    username: USERNAME,
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: clip(`${EVENT_PREFIX[alert.event]}: ${alert.incident.title}`, 256),
        url: alert.link,
        description: clip(alert.message, 4096),
        color: DISCORD_STATUS_COLOURS[alert.incident.status],
        fields: [
          { name: 'Status', value: STATUS_LABELS[alert.incident.status], inline: true },
          { name: 'Impact', value: IMPACT_LABELS[alert.incident.impact], inline: true },
          {
            name: alert.services.length === 1 ? 'Service' : 'Services',
            value: clip(alert.services.join(', ') || '–', 1024),
          },
          { name: 'Incident', value: clip(`[Open in Bayview Status](${alert.link})`, 1024) },
        ],
        timestamp: alert.at.toISOString(),
      },
    ],
  };
}

/** "Send test message" on the Notifications page. */
export function buildTestMessage(channelName: string, at: Date): DiscordWebhookPayload {
  return {
    username: USERNAME,
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: 'Test message',
        description: clip(
          `Bayview Status can post to this channel ("${channelName}"). Incident alerts will appear here.`,
          4096,
        ),
        color: DISCORD_STATUS_COLOURS.MONITORING,
        fields: [],
        timestamp: at.toISOString(),
      },
    ],
  };
}
