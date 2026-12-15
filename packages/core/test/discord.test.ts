import { describe, expect, it } from 'vitest';
import {
  buildIncidentMessage,
  buildTestMessage,
  DISCORD_STATUS_COLOURS,
  type IncidentAlert,
} from '../src/notify/discord.js';

const at = new Date('2026-12-15T14:00:00Z');
const alert = (patch: Partial<IncidentAlert> = {}): IncidentAlert => ({
  event: 'OPENED',
  incident: { title: 'Help Desk outage', status: 'INVESTIGATING', impact: 'MAJOR' },
  services: ['Help Desk'],
  message: "We're aware of a problem with Help Desk and are investigating.",
  link: 'http://localhost:3000/admin/incidents/abc',
  at,
  ...patch,
});

describe('buildIncidentMessage', () => {
  it('builds the embed: title, colour, status, impact, service and link', () => {
    expect(buildIncidentMessage(alert())).toEqual({
      username: 'Bayview Status',
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: 'Incident opened: Help Desk outage',
          url: 'http://localhost:3000/admin/incidents/abc',
          description: "We're aware of a problem with Help Desk and are investigating.",
          color: DISCORD_STATUS_COLOURS.INVESTIGATING,
          fields: [
            { name: 'Status', value: 'Investigating', inline: true },
            { name: 'Impact', value: 'Major outage', inline: true },
            { name: 'Service', value: 'Help Desk' },
            {
              name: 'Incident',
              value: '[Open in Bayview Status](http://localhost:3000/admin/incidents/abc)',
            },
          ],
          timestamp: '2026-12-15T14:00:00.000Z',
        },
      ],
    });
  });

  it.each([
    ['UPDATED', 'MONITORING', 'Incident update'],
    ['RESOLVED', 'RESOLVED', 'Incident resolved'],
  ] as const)('%s uses its prefix and the status colour', (event, status, prefix) => {
    const embed = buildIncidentMessage(
      alert({ event, incident: { title: 'X', status, impact: 'MINOR' } }),
    ).embeds[0];
    expect(embed?.title).toBe(`${prefix}: X`);
    expect(embed?.color).toBe(DISCORD_STATUS_COLOURS[status]);
  });

  it('labels several services in plural', () => {
    const embed = buildIncidentMessage(alert({ services: ['A', 'B'] })).embeds[0];
    expect(embed?.fields[2]).toEqual({ name: 'Services', value: 'A, B' });
  });

  it("clips text to Discord's limits", () => {
    const embed = buildIncidentMessage(
      alert({
        message: 'x'.repeat(5000),
        incident: { ...alert().incident, title: 'y'.repeat(300) },
      }),
    ).embeds[0];
    expect(embed?.description).toHaveLength(4096);
    expect(embed?.description.endsWith('…')).toBe(true);
    expect(embed?.title).toHaveLength(256);
  });

  it('never allows mentions, even if the message contains @everyone', () => {
    const payload = buildIncidentMessage(alert({ message: '@everyone the DC is down' }));
    expect(payload.allowed_mentions).toEqual({ parse: [] });
  });
});

describe('buildTestMessage', () => {
  it('names the channel', () => {
    const payload = buildTestMessage('#it-alerts', at);
    expect(payload.embeds[0]?.title).toBe('Test message');
    expect(payload.embeds[0]?.description).toContain('"#it-alerts"');
    expect(payload.allowed_mentions).toEqual({ parse: [] });
  });
});
