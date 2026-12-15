import { describe, expect, it } from 'vitest';
import { fieldErrorsFromZod } from '../src/api.js';
import {
  createIncidentRequestSchema,
  incidentListQuerySchema,
  postIncidentUpdateRequestSchema,
  resolveIncidentRequestSchema,
} from '../src/incidents.js';
import {
  createChannelRequestSchema,
  discordWebhookUrlSchema,
  updateChannelRequestSchema,
} from '../src/notifications.js';
import { workerEventSchema } from '../src/worker.js';

const SERVICE_ID = '0193a3c4-0000-7000-8000-000000000001';
const WEBHOOK = 'https://discord.com/api/webhooks/123456789012345678/abc_DEF-123';

function errorsOf(schema: { safeParse: (v: unknown) => unknown }, input: unknown) {
  const result = schema.safeParse(input) as
    { success: true } | { success: false; error: Parameters<typeof fieldErrorsFromZod>[0] };
  if (result.success) throw new Error('expected a validation error');
  return fieldErrorsFromZod(result.error);
}

describe('createIncidentRequestSchema', () => {
  const valid = {
    serviceIds: [SERVICE_ID],
    title: '  Printers on the shop floor not printing ',
    impact: 'MINOR',
    message: 'We know printing is down.',
  };

  it('accepts a manual incident and trims text', () => {
    expect(createIncidentRequestSchema.parse(valid).title).toBe(
      'Printers on the shop floor not printing',
    );
  });

  it.each([
    ['serviceIds', { serviceIds: [] }],
    ['serviceIds', { serviceIds: [SERVICE_ID, SERVICE_ID] }],
    ['title', { title: '   ' }],
    ['impact', { impact: 'CRITICAL' }],
    ['message', { message: 'x'.repeat(2001) }],
  ])('rejects a bad %s', (field, patch) => {
    expect(errorsOf(createIncidentRequestSchema, { ...valid, ...patch })).toHaveProperty([field]);
  });
});

describe('postIncidentUpdateRequestSchema', () => {
  it('defaults to public and keeps the status when omitted', () => {
    expect(postIncidentUpdateRequestSchema.parse({ message: 'Rebooting DC01' })).toEqual({
      message: 'Rebooting DC01',
      isPublic: true,
    });
  });

  it('accepts up to 2,000 characters', () => {
    expect(postIncidentUpdateRequestSchema.safeParse({ message: 'x'.repeat(2000) }).success).toBe(
      true,
    );
    expect(errorsOf(postIncidentUpdateRequestSchema, { message: 'x'.repeat(2001) })).toEqual({
      message: ['Use 2,000 characters or fewer'],
    });
  });

  it('does not allow RESOLVED as an update status', () => {
    expect(
      errorsOf(postIncidentUpdateRequestSchema, { message: 'done', status: 'RESOLVED' }),
    ).toHaveProperty(['status']);
  });
});

describe('resolveIncidentRequestSchema', () => {
  it('requires a root cause of at least 20 characters', () => {
    expect(errorsOf(resolveIncidentRequestSchema, { rootCause: 'too short' })).toEqual({
      rootCause: ['Write at least 20 characters'],
    });
  });

  it('counts the root cause after trimming', () => {
    expect(
      resolveIncidentRequestSchema.safeParse({ rootCause: `  ${'x'.repeat(19)}  ` }).success,
    ).toBe(false);
  });

  it('treats a blank public message as none', () => {
    expect(
      resolveIncidentRequestSchema.parse({
        rootCause: 'DNS Server service stopped after patching',
        publicMessage: '   ',
      }),
    ).toEqual({ rootCause: 'DNS Server service stopped after patching', publicMessage: undefined });
  });
});

describe('incidentListQuerySchema', () => {
  it('defaults to open incidents', () => {
    expect(incidentListQuerySchema.parse({})).toEqual({ state: 'open', page: 1, pageSize: 25 });
  });
});

describe('discordWebhookUrlSchema', () => {
  it.each([
    WEBHOOK,
    'https://discordapp.com/api/webhooks/1/tok',
    'https://discord.com/api/v10/webhooks/1/tok',
  ])('accepts %s', (url) => {
    expect(discordWebhookUrlSchema.safeParse(url).success).toBe(true);
  });

  it.each([
    'http://discord.com/api/webhooks/1/tok', // not https
    'https://discord.com.evil.test/api/webhooks/1/tok', // other host
    'https://10.10.10.3/api/webhooks/1/tok', // internal host
    'https://discord.com:8443/api/webhooks/1/tok', // other port
    'https://user:pw@discord.com/api/webhooks/1/tok', // credentials
    'https://discord.com/api/users/1', // not a webhook
    'not a url',
  ])('rejects %s', (url) => {
    expect(discordWebhookUrlSchema.safeParse(url).success).toBe(false);
  });
});

describe('channel requests', () => {
  it('requires a webhook URL on create', () => {
    expect(errorsOf(createChannelRequestSchema, { name: 'IT alerts' })).toHaveProperty([
      'webhookUrl',
    ]);
  });

  it('keeps the saved webhook when the field is blank on update', () => {
    expect(
      updateChannelRequestSchema.parse({ name: 'IT alerts', webhookUrl: '', enabled: false }),
    ).toEqual({ name: 'IT alerts', webhookUrl: undefined, enabled: false });
  });
});

describe('incident.changed event', () => {
  it('is part of the event union', () => {
    expect(workerEventSchema.parse({ type: 'incident.changed', incidentId: SERVICE_ID })).toEqual({
      type: 'incident.changed',
      incidentId: SERVICE_ID,
    });
  });
});
