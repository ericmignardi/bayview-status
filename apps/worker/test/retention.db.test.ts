import { RETENTION_LAST_RUN_KEY, retentionRunValueSchema } from '@bayview/shared';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastRetentionRun, runRetention, startRetentionJob } from '../src/jobs/retention.js';
import { createMonitor, createTestPrisma, resetDatabase } from './helpers.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());
beforeEach(() => resetDatabase(prisma));

const TZ = 'America/Toronto';
const OPTS = { retentionDays: 14, timeZone: TZ };
// 10:00 on Dec 15 in Toronto (UTC−5). Cut-off with 14 days: raw results before Dec 1 go.
const NOW = new Date('2026-12-15T15:00:00Z');

async function addResults(
  monitorId: string,
  rows: [iso: string, ok: boolean, latencyMs: number][],
) {
  await prisma.checkResult.createMany({
    data: rows.map(([iso, ok, latencyMs]) => ({
      monitorId,
      checkedAt: new Date(iso),
      ok,
      latencyMs,
    })),
  });
}

async function rollups() {
  const rows = await prisma.dailyUptime.findMany({
    orderBy: [{ monitorId: 'asc' }, { day: 'asc' }],
  });
  return rows.map((r) => ({
    monitorId: r.monitorId,
    day: r.day.toISOString().slice(0, 10),
    totalChecks: r.totalChecks,
    okChecks: r.okChecks,
    avgLatencyMs: r.avgLatencyMs,
  }));
}

const rawTimes = async () =>
  (await prisma.checkResult.findMany({ orderBy: { checkedAt: 'asc' } })).map((r) =>
    r.checkedAt.toISOString(),
  );

describe('runRetention', () => {
  it('rolls complete local days up and purges raw results before the cut-off', async () => {
    const m = await createMonitor(prisma);
    await addResults(m.id, [
      // Nov 30 in Toronto, including 23:30 local, which is already Dec 1 in UTC.
      ['2026-11-30T20:00:00.000Z', true, 20],
      ['2026-11-30T20:01:00.000Z', false, 10_000], // a timeout: left out of the average
      ['2026-12-01T04:30:00.000Z', true, 40],
      // Dec 1 00:30 local: the first day that's kept.
      ['2026-12-01T05:30:00.000Z', true, 30],
      // Today: kept and not rolled up yet (the day isn't over).
      ['2026-12-15T14:00:00.000Z', false, 5],
    ]);

    const result = await runRetention(prisma, OPTS, NOW);

    expect(result).toEqual({
      at: NOW.toISOString(),
      cutoffDay: '2026-12-01',
      rolledUpDays: 2,
      purgedResults: 3,
    });
    expect(await rollups()).toEqual([
      { monitorId: m.id, day: '2026-11-30', totalChecks: 3, okChecks: 2, avgLatencyMs: 30 },
      { monitorId: m.id, day: '2026-12-01', totalChecks: 1, okChecks: 1, avgLatencyMs: 30 },
    ]);
    expect(await rawTimes()).toEqual(['2026-12-01T05:30:00.000Z', '2026-12-15T14:00:00.000Z']);

    const setting = await prisma.appSetting.findUnique({ where: { key: RETENTION_LAST_RUN_KEY } });
    expect(retentionRunValueSchema.parse(setting?.value)).toEqual(result);
  });

  it('replaces a stale rollup with the numbers from the raw results', async () => {
    const m = await createMonitor(prisma);
    await prisma.dailyUptime.create({
      data: {
        monitorId: m.id,
        day: new Date('2026-12-10'),
        totalChecks: 99,
        okChecks: 0,
        avgLatencyMs: 1,
      },
    });
    await addResults(m.id, [['2026-12-10T17:00:00.000Z', true, 12]]);

    await runRetention(prisma, OPTS, NOW);

    expect(await rollups()).toEqual([
      { monitorId: m.id, day: '2026-12-10', totalChecks: 1, okChecks: 1, avgLatencyMs: 12 },
    ]);
  });

  it('keeps rollups whose raw results are already gone', async () => {
    const m = await createMonitor(prisma);
    await prisma.dailyUptime.create({
      data: {
        monitorId: m.id,
        day: new Date('2026-10-01'),
        totalChecks: 1440,
        okChecks: 1400,
        avgLatencyMs: 25,
      },
    });

    await runRetention(prisma, OPTS, NOW);

    expect(await rollups()).toEqual([
      { monitorId: m.id, day: '2026-10-01', totalChecks: 1440, okChecks: 1400, avgLatencyMs: 25 },
    ]);
  });

  it('changes nothing when run twice', async () => {
    const m = await createMonitor(prisma);
    await addResults(m.id, [
      ['2026-11-20T15:00:00.000Z', true, 10],
      ['2026-12-14T15:00:00.000Z', false, 10],
      ['2026-12-15T14:00:00.000Z', true, 10],
    ]);
    await runRetention(prisma, OPTS, NOW);
    const before = { rollups: await rollups(), raw: await rawTimes() };

    const second = await runRetention(prisma, OPTS, new Date(NOW.getTime() + 60_000));

    expect(second.purgedResults).toBe(0);
    expect({ rollups: await rollups(), raw: await rawTimes() }).toEqual(before);
  });

  it('records 0 days for 0 results', async () => {
    expect(await runRetention(prisma, OPTS, NOW)).toMatchObject({
      rolledUpDays: 0,
      purgedResults: 0,
    });
  });
});

describe('startRetentionJob', () => {
  const log = { info: vi.fn(), error: vi.fn() };

  it('runs on startup when it has never run', async () => {
    const m = await createMonitor(prisma);
    await addResults(m.id, [['2026-11-20T15:00:00.000Z', true, 10]]);

    const stop = startRetentionJob({ ...OPTS, prisma, log, now: () => NOW, intervalMs: 60_000 });
    await stop(); // waits for the startup run to finish

    expect(await lastRetentionRun(prisma)).toEqual(NOW);
    expect(await rawTimes()).toEqual([]);
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ purgedResults: 1 }),
      'retention job finished',
    );
  });

  it('does not run again when it already ran after 02:00 today', async () => {
    await runRetention(prisma, OPTS, new Date('2026-12-15T07:30:00Z')); // 02:30 local
    const m = await createMonitor(prisma);
    await addResults(m.id, [['2026-11-20T15:00:00.000Z', true, 10]]);

    const stop = startRetentionJob({ ...OPTS, prisma, log, now: () => NOW, intervalMs: 60_000 });
    await stop();

    expect(await lastRetentionRun(prisma)).toEqual(new Date('2026-12-15T07:30:00Z'));
    expect(await rawTimes()).toHaveLength(1);
  });

  it('logs a failure instead of throwing', async () => {
    const error = vi.fn();
    const broken = {
      appSetting: { findUnique: () => Promise.reject(new Error('database is down')) },
    } as unknown as Parameters<typeof startRetentionJob>[0]['prisma']; // only the call made here

    const stop = startRetentionJob({ ...OPTS, prisma: broken, log: { info: vi.fn(), error } });
    await stop();

    expect(error).toHaveBeenCalledOnce();
    const [fields, message] = error.mock.calls[0] as [{ err: Error }, string];
    expect(fields.err.message).toBe('database is down');
    expect(message).toBe('retention job failed');
  });
});
