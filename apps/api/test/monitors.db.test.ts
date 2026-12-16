import { createServer, type Server } from 'node:net';
import type { CheckOutcome, MonitorCheckInput } from '@bayview/core';
import {
  apiErrorSchema,
  monitorResponseSchema,
  testMonitorResponseSchema,
  type MonitorDto,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  createTestPrisma,
  createUser,
  csrf,
  resetDatabase,
  signInCookie,
} from './helpers.js';

const prisma = createTestPrisma();
const BIND_PASSWORD = 'S3cret-bind-password!';

/** Records what "Test now" was asked to run (for the saved-secret test). */
const checkCalls: MonitorCheckInput[] = [];
const fakeCheck = (input: MonitorCheckInput): Promise<CheckOutcome> => {
  checkCalls.push(input);
  return Promise.resolve({
    ok: true,
    latencyMs: 3,
    message: 'Bind OK',
    details: { stage: 'bind' },
  });
};

let app: FastifyInstance; // real drivers
let fakeApp: FastifyInstance; // fake driver, demo mode on
let tcp: Server;
let tcpPort: number;
let adminCookie: string;
let techCookie: string;
let serviceId: string;

beforeAll(async () => {
  app = await buildTestApp(prisma);
  fakeApp = await buildTestApp(prisma, { check: fakeCheck, demoMode: true });
  tcp = createServer((socket) => socket.end());
  await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve));
  tcpPort = (tcp.address() as { port: number }).port;
});
afterAll(async () => {
  await app.close();
  await fakeApp.close();
  await new Promise((resolve) => tcp.close(resolve));
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  checkCalls.length = 0;
  await createUser(prisma, { email: 'admin@bayview.local', role: 'ADMIN' });
  await createUser(prisma, { email: 'tech@bayview.local' });
  adminCookie = await signInCookie(app, 'admin@bayview.local');
  techCookie = await signInCookie(app, 'tech@bayview.local');
  const group = await prisma.serviceGroup.create({ data: { name: 'Office Systems' } });
  serviceId = (await prisma.service.create({ data: { groupId: group.id, name: 'Help Desk' } })).id;
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
const call = (method: Method, url: string, payload?: object, cookie = adminCookie, on = app) =>
  on.inject({ method, url, headers: { ...csrf, cookie }, ...(payload ? { payload } : {}) });

const ldapMonitor = () => ({
  name: 'LDAPS bind on DC01',
  serviceId,
  type: 'LDAP',
  config: {
    url: 'ldaps://dc01.bayview.local:636',
    bindDn: 'CN=svc-status,OU=Service Accounts,DC=bayview,DC=local',
  },
  bindPassword: BIND_PASSWORD,
});

async function create(body: object, on = app): Promise<MonitorDto> {
  const res = await call('POST', '/api/monitors', body, adminCookie, on);
  expect(res.statusCode, res.body).toBe(201);
  return monitorResponseSchema.parse(res.json()).monitor;
}

describe('POST /api/monitors', () => {
  it('creates a monitor with defaults; PENDING until the worker checks it', async () => {
    const m = await create({
      name: 'DB',
      serviceId,
      type: 'TCP',
      config: { host: 'db', port: 5432 },
    });
    expect(m).toMatchObject({
      status: 'PENDING',
      intervalSec: 60,
      timeoutSec: 10,
      hasSecret: false,
      config: { host: 'db', port: 5432 },
    });
    const row = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
    expect(row.timeoutMs).toBe(10_000);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'monitor.created' } });
    expect(audit.entityId).toBe(m.id);
  });

  it.each([
    ['HTTP', { url: 'not a url' }, 'config.url'],
    ['TCP', { host: 'db', port: 0 }, 'config.port'],
    [
      'DNS',
      { name: 'dc01.bayview.local', recordType: 'PTR', server: '1.1.1.1' },
      'config.recordType',
    ],
    ['LDAP', { url: 'ldaps://dc01:636', bindDn: '' }, 'config.bindDn'],
    ['PING', { host: '' }, 'config.host'],
  ])('%s: rejects an invalid config next to the field', async (type, config, field) => {
    const res = await call('POST', '/api/monitors', { name: 'x', serviceId, type, config });
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).error.fields).toHaveProperty([field]);
  });

  it('refuses SIMULATED outside demo mode, allows it in demo mode', async () => {
    const body = { name: 'Sim', serviceId, type: 'SIMULATED', config: {} };
    const res = await call('POST', '/api/monitors', body);
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).error.fields?.type).toBeDefined();
    await create(body, fakeApp);
  });

  it('requires a bind password for a new LDAP monitor', async () => {
    const res = await call('POST', '/api/monitors', { ...ldapMonitor(), bindPassword: '' });
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).error.fields?.bindPassword).toBeDefined();
  });

  it('rejects an unknown service', async () => {
    const res = await call('POST', '/api/monitors', {
      name: 'x',
      serviceId: '0193a3c4-0000-7000-8000-000000000999',
      type: 'PING',
      config: { host: 'fw01' },
    });
    expect(apiErrorSchema.parse(res.json()).error.fields?.serviceId).toBeDefined();
  });

  it('is admin only', async () => {
    const res = await call('POST', '/api/monitors', ldapMonitor(), techCookie);
    expect(res.statusCode).toBe(403);
  });
});

describe('secrets', () => {
  it('encrypts the bind password and never returns or audits it', async () => {
    const m = await create(ldapMonitor());
    expect(m.hasSecret).toBe(true);

    const row = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
    expect(row.secretEnc).not.toBeNull();
    expect(Buffer.from(row.secretEnc ?? []).toString('utf8')).not.toContain(BIND_PASSWORD);

    for (const cookie of [adminCookie, techCookie]) {
      const res = await call('GET', `/api/monitors/${m.id}`, undefined, cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain(BIND_PASSWORD);
      expect(res.body).not.toContain('secretEnc');
      expect(res.body).not.toContain(Buffer.from(row.secretEnc ?? []).toString('base64'));
    }
    const audit = await prisma.auditLog.findMany();
    expect(JSON.stringify(audit)).not.toContain(BIND_PASSWORD);
  });

  it('keeps the saved password when the field is left blank, replaces it when given', async () => {
    const m = await create(ldapMonitor());
    const before = (await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } })).secretEnc;

    const keep = await call('PUT', `/api/monitors/${m.id}`, { ...ldapMonitor(), bindPassword: '' });
    expect(keep.statusCode).toBe(200);
    const kept = (await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } })).secretEnc;
    expect(Buffer.from(kept ?? []).equals(Buffer.from(before ?? []))).toBe(true);

    await call('PUT', `/api/monitors/${m.id}`, { ...ldapMonitor(), bindPassword: 'another-one' });
    const replaced = (await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } })).secretEnc;
    expect(Buffer.from(replaced ?? []).equals(Buffer.from(before ?? []))).toBe(false);
    const audit = await prisma.auditLog.findMany({ where: { action: 'monitor.updated' } });
    expect(audit.at(-1)?.details).toMatchObject({ changed: ['bindPassword'] });
  });

  it('drops the secret when the type changes away from LDAP', async () => {
    const m = await create(ldapMonitor());
    const res = await call('PUT', `/api/monitors/${m.id}`, {
      name: 'now tcp',
      serviceId,
      type: 'TCP',
      config: { host: 'dc01', port: 636 },
    });
    expect(monitorResponseSchema.parse(res.json()).monitor.hasSecret).toBe(false);
  });
});

describe('PUT /api/monitors/:id', () => {
  it('resets the status to PENDING when the target changes, not for a rename', async () => {
    const m = await create({
      name: 'DB',
      serviceId,
      type: 'TCP',
      config: { host: 'db', port: 5432 },
    });
    await prisma.monitor.update({ where: { id: m.id }, data: { status: 'DOWN' } });
    const body = { name: 'DB renamed', serviceId, type: 'TCP', config: { port: 5432, host: 'db' } };

    const renamed = await call('PUT', `/api/monitors/${m.id}`, body);
    expect(monitorResponseSchema.parse(renamed.json()).monitor.status).toBe('DOWN');

    const retargeted = await call('PUT', `/api/monitors/${m.id}`, {
      ...body,
      config: { host: 'db', port: 5433 },
    });
    expect(monitorResponseSchema.parse(retargeted.json()).monitor.status).toBe('PENDING');
    const events = await prisma.statusEvent.findMany({ where: { monitorId: m.id } });
    expect(events.map((e) => [e.fromStatus, e.toStatus])).toEqual([['DOWN', 'PENDING']]);
  });
});

describe('pause, resume and delete (US-07)', () => {
  it('pauses and resumes, recording status events and audit rows', async () => {
    const m = await create({ name: 'Ping', serviceId, type: 'PING', config: { host: 'fw01' } });
    await prisma.monitor.update({
      where: { id: m.id },
      data: { status: 'UP', consecutiveSuccesses: 5 },
    });

    const paused = await call('POST', `/api/monitors/${m.id}/pause`);
    expect(monitorResponseSchema.parse(paused.json()).monitor.status).toBe('PAUSED');
    expect((await call('POST', `/api/monitors/${m.id}/pause`)).statusCode).toBe(200); // idempotent

    const resumed = await call('POST', `/api/monitors/${m.id}/resume`);
    expect(monitorResponseSchema.parse(resumed.json()).monitor.status).toBe('PENDING');
    expect((await call('POST', `/api/monitors/${m.id}/resume`)).statusCode).toBe(409);

    const events = await prisma.statusEvent.findMany({
      where: { monitorId: m.id },
      orderBy: { at: 'asc' },
    });
    expect(events.map((e) => `${e.fromStatus}>${e.toStatus}`)).toEqual([
      'UP>PAUSED',
      'PAUSED>PENDING',
    ]);
    const actions = (await prisma.auditLog.findMany()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['monitor.paused', 'monitor.resumed']));
  });

  it('deletes only when the name is typed exactly, with its results, events and rollups', async () => {
    const m = await create({
      name: 'Ping FW01',
      serviceId,
      type: 'PING',
      config: { host: 'fw01' },
    });
    await prisma.checkResult.create({ data: { monitorId: m.id, ok: true, latencyMs: 1 } });
    await prisma.statusEvent.create({
      data: { monitorId: m.id, fromStatus: 'PENDING', toStatus: 'UP' },
    });
    await prisma.dailyUptime.create({
      data: {
        monitorId: m.id,
        day: new Date('2026-12-01'),
        totalChecks: 1440,
        okChecks: 1440,
        avgLatencyMs: 12,
      },
    });

    const wrong = await call('DELETE', `/api/monitors/${m.id}`, { confirmName: 'ping fw01' });
    expect(wrong.statusCode).toBe(400);
    expect(apiErrorSchema.parse(wrong.json()).error.fields?.confirmName).toBeDefined();

    const ok = await call('DELETE', `/api/monitors/${m.id}`, { confirmName: 'Ping FW01' });
    expect(ok.statusCode).toBe(204);
    expect(await prisma.monitor.count()).toBe(0);
    expect(await prisma.checkResult.count()).toBe(0);
    expect(await prisma.statusEvent.count()).toBe(0);
    expect(await prisma.dailyUptime.count()).toBe(0);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'monitor.deleted' } });
    expect(audit.entityId).toBe(m.id);
  });

  it('pause and delete are admin only', async () => {
    const m = await create({ name: 'Ping', serviceId, type: 'PING', config: { host: 'fw01' } });
    expect((await call('POST', `/api/monitors/${m.id}/pause`, {}, techCookie)).statusCode).toBe(
      403,
    );
    expect(
      (await call('DELETE', `/api/monitors/${m.id}`, { confirmName: 'Ping' }, techCookie))
        .statusCode,
    ).toBe(403);
  });
});

describe('POST /api/monitors/test (US-04)', () => {
  it('runs a real check and stores nothing', async () => {
    const ok = await call('POST', '/api/monitors/test', {
      type: 'TCP',
      config: { host: '127.0.0.1', port: tcpPort },
      timeoutSec: 2,
    });
    expect(ok.statusCode).toBe(200);
    expect(testMonitorResponseSchema.parse(ok.json())).toMatchObject({ ok: true });

    tcp.close();
    const closed = await call('POST', '/api/monitors/test', {
      type: 'TCP',
      config: { host: '127.0.0.1', port: tcpPort },
      timeoutSec: 2,
    });
    expect(testMonitorResponseSchema.parse(closed.json()).ok).toBe(false);
    expect(await prisma.checkResult.count()).toBe(0);
    tcp = createServer((socket) => socket.end());
  });

  it("leaves a saved monitor's status untouched when testing it (monitorId)", async () => {
    const m = await create({
      name: 'TCP probe',
      serviceId,
      type: 'TCP',
      config: { host: '127.0.0.1', port: tcpPort },
    });
    await prisma.monitor.update({
      where: { id: m.id },
      data: { status: 'UP', consecutiveSuccesses: 3 },
    });
    const before = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });

    tcp.close(); // the test check now fails
    const res = await call('POST', '/api/monitors/test', {
      type: 'TCP',
      config: { host: '127.0.0.1', port: tcpPort },
      timeoutSec: 2,
      monitorId: m.id,
    });
    tcp = createServer((socket) => socket.end());
    expect(testMonitorResponseSchema.parse(res.json()).ok).toBe(false);

    const after = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
    expect(after).toEqual(before);
    expect(await prisma.checkResult.count()).toBe(0);
    expect(await prisma.statusEvent.count({ where: { monitorId: m.id } })).toBe(0);
  });

  it('uses the saved bind password when editing with the field blank', async () => {
    const m = await create(ldapMonitor(), fakeApp);
    const res = await call(
      'POST',
      '/api/monitors/test',
      { ...ldapMonitor(), bindPassword: '', monitorId: m.id },
      adminCookie,
      fakeApp,
    );
    expect(res.statusCode).toBe(200);
    expect(checkCalls.at(-1)?.secret).toBe(BIND_PASSWORD);
    expect(res.body).not.toContain(BIND_PASSWORD);
  });

  it('needs a bind password when there is no saved one', async () => {
    const res = await call('POST', '/api/monitors/test', { ...ldapMonitor(), bindPassword: '' });
    expect(res.statusCode).toBe(400);
  });

  it('is admin only', async () => {
    const res = await call(
      'POST',
      '/api/monitors/test',
      { type: 'PING', config: { host: 'x' } },
      techCookie,
    );
    expect(res.statusCode).toBe(403);
  });
});
