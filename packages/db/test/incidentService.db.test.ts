import { IncidentRuleError } from '@bayview/core';
import type { MonitorStatus } from '@bayview/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  acknowledgeIncident,
  applyMonitorStatusChange,
  createManualIncident,
  createPrismaClient,
  IncidentNotFoundError,
  postIncidentUpdate,
  resolveIncident,
  type PrismaClient,
} from '../src/index.js';

const prisma: PrismaClient = createPrismaClient(process.env.TEST_DATABASE_URL ?? '');
afterAll(() => prisma.$disconnect());

let serviceId: string;
let otherServiceId: string;
let monitorA: string;
let monitorB: string;
let userId: string;
const t0 = new Date('2026-12-15T14:00:00Z');
const at = (sec: number) => new Date(t0.getTime() + sec * 1000);

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "Incident", "Monitor", "Service", "ServiceGroup", "User" RESTART IDENTITY CASCADE',
  );
  const group = await prisma.serviceGroup.create({ data: { name: 'Office Systems' } });
  const service = await prisma.service.create({ data: { name: 'Help Desk', groupId: group.id } });
  const other = await prisma.service.create({
    data: { name: 'Asset Inventory', groupId: group.id },
  });
  serviceId = service.id;
  otherServiceId = other.id;
  const mk = (name: string) =>
    prisma.monitor.create({
      data: { serviceId, name, type: 'TCP', config: { host: 'h', port: 1 }, status: 'UP' },
    });
  monitorA = (await mk('osTicket web')).id;
  monitorB = (await mk('osTicket DB')).id;
  userId = (
    await prisma.user.create({
      data: { email: 'tech@bayview.local', name: 'Tess Tech', passwordHash: 'x' },
    })
  ).id;
});

/** Sets a monitor's status, then runs the incident rules like runCheck does. */
async function change(monitorId: string, to: MonitorStatus, sec: number, from?: MonitorStatus) {
  return prisma.$transaction(async (tx) => {
    const m = await tx.monitor.update({ where: { id: monitorId }, data: { status: to } });
    return applyMonitorStatusChange(tx, {
      monitorId,
      monitorName: m.name,
      serviceId: m.serviceId,
      from: from ?? (to === 'DOWN' ? 'UP' : 'DOWN'),
      to,
      message: 'connect ECONNREFUSED 10.10.10.20:443',
      at: at(sec),
    });
  });
}

const incidents = () =>
  prisma.incident.findMany({
    include: { updates: { orderBy: { createdAt: 'asc' } }, services: true },
    orderBy: { startedAt: 'asc' },
  });

describe('automatic incidents (US-09)', () => {
  it('opens one AUTO incident with an internal and a public system update', async () => {
    const changes = await change(monitorA, 'DOWN', 0);
    const [incident, ...rest] = await incidents();
    expect(rest).toHaveLength(0);
    expect(incident).toMatchObject({
      title: 'Help Desk outage',
      status: 'INVESTIGATING',
      source: 'AUTO',
      impact: 'MINOR', // monitor B is still UP
      startedAt: t0,
      services: [{ serviceId }],
    });
    expect(incident?.updates.map((u) => [u.isPublic, u.authorId, u.message])).toEqual([
      [false, null, 'Automated: osTicket web failing: connect ECONNREFUSED 10.10.10.20:443'],
      [true, null, "We're aware of a problem with Help Desk and are investigating."],
    ]);
    // Only the public text goes to Discord.
    expect(changes).toEqual([
      {
        incidentId: incident?.id,
        action: 'opened',
        alerts: [
          {
            incidentId: incident?.id,
            event: 'OPENED',
            status: 'INVESTIGATING',
            message: "We're aware of a problem with Help Desk and are investigating.",
          },
        ],
      },
    ]);
  });

  it('is MAJOR when every monitor in the service is down', async () => {
    await prisma.monitor.update({ where: { id: monitorB }, data: { status: 'DOWN' } });
    await change(monitorA, 'DOWN', 0);
    expect((await incidents())[0]?.impact).toBe('MAJOR');
  });

  it("doesn't open a duplicate: a second failing monitor adds an internal update", async () => {
    await change(monitorA, 'DOWN', 0);
    const changes = await change(monitorB, 'DOWN', 30);
    const all = await incidents();
    expect(all).toHaveLength(1);
    const last = all[0]?.updates.at(-1);
    expect(last).toMatchObject({ isPublic: false, status: 'INVESTIGATING' });
    expect(last?.message).toMatch(/^Automated: osTicket DB failing/);
    expect(changes).toEqual([{ incidentId: all[0]?.id, action: 'attached', alerts: [] }]);
  });

  it('opens only one incident when two monitors fail at the same moment', async () => {
    await Promise.all([change(monitorA, 'DOWN', 0), change(monitorB, 'DOWN', 0)]);
    expect(await incidents()).toHaveLength(1);
  });

  it('ignores transitions other than DOWN and UP', async () => {
    expect(await change(monitorA, 'PENDING', 0, 'PAUSED')).toEqual([]);
    expect(await incidents()).toHaveLength(0);
  });

  it('attaches to an open MANUAL incident on the service', async () => {
    const manual = await prisma.$transaction((tx) =>
      createManualIncident(tx, {
        serviceIds: [serviceId],
        title: 'Help desk slow',
        impact: 'MINOR',
        message: 'Looking into it',
        userId,
        at: t0,
      }),
    );
    await change(monitorA, 'DOWN', 10);
    const all = await incidents();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: manual.incidentId, status: 'INVESTIGATING' });
    expect(all[0]?.updates.at(-1)?.isPublic).toBe(false);
  });
});

describe('recovery and re-failure (US-13)', () => {
  it('moves to MONITORING once every monitor is UP, with a public update', async () => {
    await prisma.monitor.update({ where: { id: monitorB }, data: { status: 'DOWN' } });
    await change(monitorA, 'DOWN', 0);
    expect(await change(monitorA, 'UP', 60)).toEqual([]); // B still down
    const changes = await change(monitorB, 'UP', 90);
    const [incident] = await incidents();
    expect(incident?.status).toBe('MONITORING');
    expect(incident?.updates.at(-1)).toMatchObject({
      status: 'MONITORING',
      isPublic: true,
      authorId: null,
      message: "Help Desk has recovered. We're monitoring to make sure it stays stable.",
    });
    expect(changes[0]).toMatchObject({
      action: 'recovered',
      alerts: [{ event: 'UPDATED', status: 'MONITORING' }],
    });
  });

  it('goes back to INVESTIGATING if it fails again while MONITORING (no new incident)', async () => {
    await change(monitorA, 'DOWN', 0);
    await change(monitorA, 'UP', 60);
    const changes = await change(monitorA, 'DOWN', 120);
    const all = await incidents();
    expect(all).toHaveLength(1);
    expect(all[0]?.status).toBe('INVESTIGATING');
    expect(changes[0]).toMatchObject({
      action: 'refailed',
      alerts: [{ event: 'UPDATED', status: 'INVESTIGATING' }],
    });
  });

  it('opens a new incident after the previous one was resolved', async () => {
    const [first] = await change(monitorA, 'DOWN', 0);
    await prisma.$transaction((tx) =>
      resolveIncident(tx, {
        incidentId: first?.incidentId ?? '',
        userId,
        rootCause: 'osTicket container stopped by a bad update',
        at: at(60),
      }),
    );
    await change(monitorB, 'DOWN', 120);
    expect((await incidents()).map((i) => i.status)).toEqual(['RESOLVED', 'INVESTIGATING']);
  });

  it('ignores disabled monitors when deciding recovery', async () => {
    await prisma.monitor.update({
      where: { id: monitorB },
      data: { status: 'DOWN', enabled: false },
    });
    await change(monitorA, 'DOWN', 0);
    await change(monitorA, 'UP', 60);
    expect((await incidents())[0]?.status).toBe('MONITORING');
  });

  it("doesn't recover MANUAL incidents", async () => {
    await prisma.$transaction((tx) =>
      createManualIncident(tx, {
        serviceIds: [serviceId],
        title: 'Printers',
        impact: 'MINOR',
        message: 'Printers are down',
        userId,
        at: t0,
      }),
    );
    expect(await change(monitorA, 'UP', 30, 'PENDING')).toEqual([]);
    expect((await incidents())[0]?.status).toBe('INVESTIGATING');
  });
});

describe("people's actions", () => {
  async function openAuto() {
    const [opened] = await change(monitorA, 'DOWN', 0);
    return opened?.incidentId ?? '';
  }

  it('creates a MANUAL incident over several services (US-15)', async () => {
    const result = await prisma.$transaction((tx) =>
      createManualIncident(tx, {
        serviceIds: [serviceId, otherServiceId],
        title: 'Shop floor printers not printing',
        impact: 'MINOR',
        message: 'Printing is down on the shop floor.',
        userId,
        at: t0,
      }),
    );
    const [incident] = await incidents();
    expect(incident).toMatchObject({
      source: 'MANUAL',
      createdById: userId,
      status: 'INVESTIGATING',
    });
    expect(incident?.services).toHaveLength(2);
    expect(incident?.updates).toMatchObject([{ isPublic: true, authorId: userId }]);
    expect(result.alerts).toMatchObject([{ event: 'OPENED' }]);
    // Monitors are untouched.
    expect((await prisma.monitor.findMany()).map((m) => m.status)).toEqual(['UP', 'UP']);
  });

  it('refuses a manual incident on a service that already has one open', async () => {
    await openAuto();
    await expect(
      prisma.$transaction((tx) =>
        createManualIncident(tx, {
          serviceIds: [serviceId],
          title: 'x',
          impact: 'MINOR',
          message: 'x',
          userId,
          at: t0,
        }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('refuses unknown services', async () => {
    await expect(
      prisma.$transaction((tx) =>
        createManualIncident(tx, {
          serviceIds: ['0193a3c4-0000-7000-8000-000000000099'],
          title: 'x',
          impact: 'MINOR',
          message: 'x',
          userId,
          at: t0,
        }),
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('acknowledges once (US-11)', async () => {
    const id = await openAuto();
    await prisma.$transaction((tx) =>
      acknowledgeIncident(tx, { incidentId: id, userId, at: at(90) }),
    );
    const row = await prisma.incident.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ acknowledgedAt: at(90), acknowledgedById: userId });
    await expect(
      prisma.$transaction((tx) => acknowledgeIncident(tx, { incidentId: id, userId, at: at(95) })),
    ).rejects.toBeInstanceOf(IncidentRuleError);
  });

  it('posts updates: public ones become alerts, internal ones do not (US-12)', async () => {
    const id = await openAuto();
    const pub = await prisma.$transaction((tx) =>
      postIncidentUpdate(tx, {
        incidentId: id,
        userId,
        request: { message: 'Restarting the container', status: 'IDENTIFIED', isPublic: true },
        at: at(100),
      }),
    );
    expect(pub).toMatchObject({
      statusChanged: true,
      newStatus: 'IDENTIFIED',
      alerts: [{ event: 'UPDATED', status: 'IDENTIFIED', message: 'Restarting the container' }],
    });
    const internal = await prisma.$transaction((tx) =>
      postIncidentUpdate(tx, {
        incidentId: id,
        userId,
        request: { message: 'docker logs show OOM', isPublic: false },
        at: at(110),
      }),
    );
    expect(internal).toMatchObject({ statusChanged: false, alerts: [] });
    const [incident] = await incidents();
    expect(incident?.status).toBe('IDENTIFIED');
    expect(incident?.updates.slice(-2).map((u) => [u.status, u.isPublic, u.authorId])).toEqual([
      ['IDENTIFIED', true, userId],
      ['IDENTIFIED', false, userId],
    ]);
  });

  it('resolves with a root cause, then only takes internal notes (US-14)', async () => {
    const id = await openAuto();
    const result = await prisma.$transaction((tx) =>
      resolveIncident(tx, {
        incidentId: id,
        userId,
        rootCause: '  osTicket container ran out of memory  ',
        publicMessage: 'The help desk is working normally again.',
        at: at(600),
      }),
    );
    expect(result.alerts).toEqual([
      {
        incidentId: id,
        event: 'RESOLVED',
        status: 'RESOLVED',
        message: 'The help desk is working normally again.',
      },
    ]);
    const row = await prisma.incident.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      status: 'RESOLVED',
      resolvedAt: at(600),
      rootCause: 'osTicket container ran out of memory',
    });

    await expect(
      prisma.$transaction((tx) =>
        resolveIncident(tx, { incidentId: id, userId, rootCause: 'x'.repeat(30), at: at(700) }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      prisma.$transaction((tx) =>
        postIncidentUpdate(tx, {
          incidentId: id,
          userId,
          request: { message: 'public', isPublic: true },
          at: at(700),
        }),
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await prisma.$transaction((tx) =>
      postIncidentUpdate(tx, {
        incidentId: id,
        userId,
        request: { message: 'Added memory limit alert', isPublic: false },
        at: at(700),
      }),
    );
    expect((await incidents())[0]?.updates.at(-1)).toMatchObject({
      status: 'RESOLVED',
      isPublic: false,
    });
  });

  it('rejects a short root cause', async () => {
    const id = await openAuto();
    await expect(
      prisma.$transaction((tx) =>
        resolveIncident(tx, { incidentId: id, userId, rootCause: 'it broke', at: at(60) }),
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('throws IncidentNotFoundError for an unknown id', async () => {
    const missing = '0193a3c4-0000-7000-8000-000000000099';
    for (const action of [
      (tx: Parameters<typeof acknowledgeIncident>[0]) =>
        acknowledgeIncident(tx, { incidentId: missing, userId, at: t0 }),
      (tx: Parameters<typeof acknowledgeIncident>[0]) =>
        postIncidentUpdate(tx, {
          incidentId: missing,
          userId,
          request: { message: 'x', isPublic: false },
          at: t0,
        }),
      (tx: Parameters<typeof acknowledgeIncident>[0]) =>
        resolveIncident(tx, { incidentId: missing, userId, rootCause: 'x'.repeat(25), at: t0 }),
    ]) {
      await expect(prisma.$transaction(action)).rejects.toBeInstanceOf(IncidentNotFoundError);
    }
  });
});
