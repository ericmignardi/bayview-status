import { WORKER_HEARTBEAT_KEY, heartbeatValueSchema } from '@bayview/shared';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startHeartbeat, writeHeartbeat } from '../src/heartbeat.js';
import { createTestPrisma, resetDatabase, silentLog } from './helpers.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());
beforeEach(() => resetDatabase(prisma));

const read = async () => {
  const row = await prisma.appSetting.findUniqueOrThrow({ where: { key: WORKER_HEARTBEAT_KEY } });
  return heartbeatValueSchema.parse(row.value).at;
};

describe('heartbeat', () => {
  it('creates the setting, then updates it', async () => {
    await writeHeartbeat(prisma, new Date('2026-12-15T12:00:00Z'));
    expect(await read()).toBe('2026-12-15T12:00:00.000Z');
    await writeHeartbeat(prisma, new Date('2026-12-15T12:00:30Z'));
    expect(await read()).toBe('2026-12-15T12:00:30.000Z');
    expect(await prisma.appSetting.count()).toBe(1);
  });

  it('beats immediately and on every interval until stopped', async () => {
    const stop = startHeartbeat(prisma, silentLog, 50);
    try {
      const first = await vi.waitFor(read);
      await vi.waitFor(async () => expect(await read()).not.toBe(first));
    } finally {
      stop();
    }
  });

  it('logs a failed write instead of throwing', async () => {
    const broken = {
      appSetting: { upsert: () => Promise.reject(new Error('db down')) },
    } as unknown as typeof prisma; // only the method the heartbeat calls
    const log = { ...silentLog, error: vi.fn(), debug: vi.fn() } as unknown as typeof silentLog;
    const stop = startHeartbeat(broken, log, 1_000);
    await vi.waitFor(() => expect(log.error).toHaveBeenCalledOnce());
    stop();
  });
});
