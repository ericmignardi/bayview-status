import { describe, expect, it } from 'vitest';
import {
  publicIncidentResponseSchema,
  publicStatusResponseSchema,
  type PublicIncidentSummary,
  type PublicIncidentUpdate,
  type PublicStatusResponse,
} from '../src/publicStatus.js';
import { retentionRunValueSchema } from '../src/worker.js';

const INCIDENT_ID = '0193a3c4-0000-7000-8000-000000000001';

const update: PublicIncidentUpdate = {
  status: 'INVESTIGATING',
  message: "We're aware of a problem with Help Desk and are investigating.",
  createdAt: '2026-12-15T19:11:00.000Z',
};

const incident: PublicIncidentSummary = {
  id: INCIDENT_ID,
  title: 'Help Desk outage',
  status: 'INVESTIGATING',
  impact: 'MINOR',
  startedAt: '2026-12-15T19:11:00.000Z',
  resolvedAt: null,
  services: ['Help Desk'],
  latestUpdate: update,
};

const valid: PublicStatusResponse = {
  generatedAt: '2026-12-15T19:14:00.000Z',
  overall: 'PARTIAL_OUTAGE',
  activeIncidents: [incident],
  groups: [
    {
      name: 'Office Systems',
      services: [
        {
          name: 'Help Desk',
          description: 'The IT help desk portal for tickets',
          status: 'OUTAGE',
          uptime90d: 99.98,
          uptime30d: 100,
          days: [
            { day: '2026-12-14', uptime: 100, level: 'ok' },
            { day: '2026-12-15', uptime: null, level: 'none' },
          ],
        },
      ],
    },
  ],
  historyDays: ['2026-12-15', '2026-12-14'],
  recentIncidents: [incident],
};

describe('publicStatusResponseSchema', () => {
  it('accepts the public shape', () => {
    expect(publicStatusResponseSchema.parse(valid)).toEqual(valid);
  });

  // The schemas are the last line of defence against leaks: any field that isn't on the
  // allowlist is rejected, at any depth.
  it.each([
    ['top level', { ...valid, checker: { offline: false } }],
    [
      'service',
      {
        ...valid,
        groups: [
          { ...valid.groups[0], services: [{ ...valid.groups[0]!.services[0], monitors: [] }] },
        ],
      },
    ],
    ['group', { ...valid, groups: [{ ...valid.groups[0], id: INCIDENT_ID }] }],
    [
      'incident',
      { ...valid, activeIncidents: [{ ...incident, rootCause: 'Disk full on 10.10.10.5' }] },
    ],
    [
      'update',
      {
        ...valid,
        activeIncidents: [{ ...incident, latestUpdate: { ...update, isPublic: false } }],
      },
    ],
    [
      'update author',
      {
        ...valid,
        activeIncidents: [{ ...incident, latestUpdate: { ...update, author: { name: 'Tess' } } }],
      },
    ],
  ])('rejects an extra field on the %s', (_where, input) => {
    expect(publicStatusResponseSchema.safeParse(input).success).toBe(false);
  });

  it('rejects a day that is not YYYY-MM-DD', () => {
    expect(
      publicStatusResponseSchema.safeParse({ ...valid, historyDays: ['Dec 15'] }).success,
    ).toBe(false);
  });

  it('rejects an uptime outside 0–100', () => {
    const service = { ...valid.groups[0]!.services[0]!, uptime90d: 100.5 };
    expect(
      publicStatusResponseSchema.safeParse({
        ...valid,
        groups: [{ name: 'Office Systems', services: [service] }],
      }).success,
    ).toBe(false);
  });
});

describe('publicIncidentResponseSchema', () => {
  const { latestUpdate: _latest, ...base } = incident;
  const detail = { ...base, updates: [update] };

  it('accepts the public incident', () => {
    const body = { generatedAt: '2026-12-15T19:14:00.000Z', incident: detail };
    expect(publicIncidentResponseSchema.parse(body)).toEqual(body);
  });

  it('rejects internal fields', () => {
    for (const extra of [{ source: 'AUTO' }, { acknowledgedBy: null }, { rootCause: null }]) {
      expect(
        publicIncidentResponseSchema.safeParse({
          generatedAt: '2026-12-15T19:14:00.000Z',
          incident: { ...detail, ...extra },
        }).success,
      ).toBe(false);
    }
  });
});

describe('retentionRunValueSchema', () => {
  it('parses what the worker stores', () => {
    const value = {
      at: '2026-12-15T07:00:00.000Z',
      cutoffDay: '2026-12-01',
      rolledUpDays: 42,
      purgedResults: 1234,
    };
    expect(retentionRunValueSchema.parse(value)).toEqual(value);
  });
});
