import { encryptSecret, parseEncryptionKey } from '@bayview/core';
import type { PrismaClient } from '@bayview/db';
import { expect } from 'vitest';
import { createUser, testEnv } from './helpers.js';

// A database full of things the public pages must never show (PRD §8: no hostnames, IPs,
// monitor names or raw error messages), each one distinctive enough to search for in a
// response body. Used by the public API tests.

export const NOW = new Date('2026-12-15T15:00:00.000Z'); // 10:00 in Toronto
export const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
export const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

/** Strings that must not appear anywhere in a public response. */
export const INTERNAL_STRINGS = [
  'LDAPS bind on DC01', // monitor name
  'dc01.bayview.local', // hostname
  '10.10.10.5', // IP address
  'ECONNREFUSED', // raw error
  'svc-status', // bind DN / root cause
  'Automated:', // the internal system update
  'Tess Tech', // a staff member's name
  'tech@bayview.local', // and email
  'Root cause:', // the root cause text
  'Lab Tools', // a hidden service
  'Hidden-only incident', // an incident on a hidden service only
] as const;

/** Keys that would mean a staff-only field slipped into a public shape. */
export const INTERNAL_KEYS = [
  'monitors',
  'monitorId',
  'config',
  'target',
  'host',
  'url',
  'isPublic',
  'source',
  'rootCause',
  'author',
  'acknowledgedBy',
  'createdBy',
  'details',
  'secretEnc',
] as const;

export interface PublicFixture {
  helpDeskId: string;
  ldapMonitorId: string;
  activeIncidentId: string;
  resolvedIncidentId: string;
  hiddenIncidentId: string;
}

/** Office Systems → Help Desk (public, with a failing LDAPS monitor) + a hidden service. */
export async function seedPublicFixture(prisma: PrismaClient): Promise<PublicFixture> {
  const tech = await createUser(prisma, { email: 'tech@bayview.local', name: 'Tess Tech' });

  const office = await prisma.serviceGroup.create({
    data: { name: 'Office Systems', sortOrder: 1 },
  });
  const internal = await prisma.serviceGroup.create({ data: { name: 'Internal', sortOrder: 2 } });
  const helpDesk = await prisma.service.create({
    data: { groupId: office.id, name: 'Help Desk', description: 'The IT help desk portal' },
  });
  const hidden = await prisma.service.create({
    data: { groupId: internal.id, name: 'Lab Tools', isPublic: false },
  });

  const ldap = await prisma.monitor.create({
    data: {
      serviceId: helpDesk.id,
      name: 'LDAPS bind on DC01',
      type: 'LDAP',
      config: {
        url: 'ldaps://dc01.bayview.local:636',
        bindDn: 'CN=svc-status,OU=Service Accounts,DC=bayview,DC=local',
        tlsServername: 'dc01.bayview.local',
      },
      secretEnc: encryptSecret(
        'hunter2-bind-password',
        parseEncryptionKey(testEnv.APP_ENCRYPTION_KEY),
      ),
      status: 'DOWN',
      lastCheckedAt: minutesAgo(1),
    },
  });
  await prisma.monitor.create({
    data: {
      serviceId: hidden.id,
      name: 'Lab Tools ping 10.10.10.5',
      type: 'PING',
      config: { host: '10.10.10.5' },
      status: 'UP',
    },
  });
  await prisma.checkResult.create({
    data: {
      monitorId: ldap.id,
      checkedAt: minutesAgo(1),
      ok: false,
      latencyMs: 12,
      message: 'connect ECONNREFUSED 10.10.10.5:636',
      details: { remoteAddress: '10.10.10.5' },
    },
  });

  const active = await prisma.incident.create({
    data: {
      title: 'Help Desk outage',
      impact: 'MINOR',
      source: 'AUTO',
      startedAt: minutesAgo(30),
      acknowledgedAt: minutesAgo(25),
      acknowledgedById: tech.id,
      // Also on the hidden service: that one must not be named.
      services: { create: [{ serviceId: helpDesk.id }, { serviceId: hidden.id }] },
      updates: {
        create: [
          {
            status: 'INVESTIGATING',
            isPublic: false,
            message: 'Automated: LDAPS bind on DC01 failing: connect ECONNREFUSED 10.10.10.5:636',
            createdAt: minutesAgo(30),
          },
          {
            status: 'INVESTIGATING',
            message: "We're aware of a problem with Help Desk and are investigating.",
            createdAt: minutesAgo(30),
          },
          {
            status: 'IDENTIFIED',
            message: 'We found the cause and are fixing it.',
            authorId: tech.id,
            createdAt: minutesAgo(10),
          },
          // The newest update is internal: the public "latest update" must skip it.
          {
            status: 'IDENTIFIED',
            isPublic: false,
            message: 'Tess Tech: restarting dc01.bayview.local',
            authorId: tech.id,
            createdAt: minutesAgo(5),
          },
        ],
      },
    },
  });

  const resolved = await prisma.incident.create({
    data: {
      title: 'Help Desk slow',
      impact: 'MAJOR',
      source: 'MANUAL',
      status: 'RESOLVED',
      startedAt: daysAgo(3),
      resolvedAt: new Date(daysAgo(3).getTime() + 47 * 60_000),
      rootCause: 'Root cause: svc-status password expired on dc01.bayview.local',
      createdById: tech.id,
      services: { create: { serviceId: helpDesk.id } },
      updates: {
        create: [
          { status: 'INVESTIGATING', message: 'The Help Desk is slow.', createdAt: daysAgo(3) },
          {
            status: 'RESOLVED',
            message: 'The Help Desk is working normally again.',
            createdAt: new Date(daysAgo(3).getTime() + 47 * 60_000),
          },
        ],
      },
    },
  });

  const hiddenIncident = await prisma.incident.create({
    data: {
      title: 'Hidden-only incident',
      impact: 'MAJOR',
      source: 'MANUAL',
      startedAt: minutesAgo(60),
      services: { create: { serviceId: hidden.id } },
      updates: { create: { status: 'INVESTIGATING', message: 'Lab Tools are down.' } },
    },
  });

  return {
    helpDeskId: helpDesk.id,
    ldapMonitorId: ldap.id,
    activeIncidentId: active.id,
    resolvedIncidentId: resolved.id,
    hiddenIncidentId: hiddenIncident.id,
  };
}

function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) collectKeys(v, keys);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      keys.add(k);
      collectKeys(v, keys);
    }
  }
  return keys;
}

/** Fails if any internal string or key appears anywhere in a public response body. */
export function expectNothingInternal(body: string): void {
  for (const s of INTERNAL_STRINGS) expect(body, `response contains "${s}"`).not.toContain(s);
  const keys = collectKeys(JSON.parse(body));
  for (const k of INTERNAL_KEYS) expect(keys.has(k), `response has a "${k}" field`).toBe(false);
}
