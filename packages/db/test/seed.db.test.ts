import { verifyPassword } from '@bayview/core';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { BAYVIEW_SERVICE_GROUPS, createPrismaClient, seedBase } from '../src/index.js';

const prisma = createPrismaClient(process.env.TEST_DATABASE_URL ?? '');
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "User", "Session", "Service", "ServiceGroup", "AuditLog" RESTART IDENTITY CASCADE',
  );
});

const options = { adminEmail: 'Admin@Bayview.local', adminPassword: 'first-password-123' };

describe('seedBase', () => {
  it('creates a lower-cased admin with an argon2id hash, and every Bayview service', async () => {
    const result = await seedBase(prisma, options);
    expect(result).toEqual({ adminCreated: true, groupsCreated: 3, servicesCreated: 5 });

    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@bayview.local' } });
    expect(admin.role).toBe('ADMIN');
    expect(admin.isActive).toBe(true);
    await expect(verifyPassword(admin.passwordHash, 'first-password-123')).resolves.toBe(true);

    const services = await prisma.service.findMany({ include: { group: true } });
    const expected = BAYVIEW_SERVICE_GROUPS.flatMap((g) =>
      g.services.map((s) => `${g.name} / ${s.name}`),
    );
    expect(services.map((s) => `${s.group.name} / ${s.name}`).sort()).toEqual(expected.sort());
  });

  it('is idempotent and never resets the admin password or edited services', async () => {
    await seedBase(prisma, options);
    await prisma.service.update({
      where: { name: 'Help Desk' },
      data: { description: 'Edited by an admin' },
    });

    const second = await seedBase(prisma, { ...options, adminPassword: 'other-password-456' });
    expect(second).toEqual({ adminCreated: false, groupsCreated: 0, servicesCreated: 0 });

    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@bayview.local' } });
    await expect(verifyPassword(admin.passwordHash, 'first-password-123')).resolves.toBe(true);
    const helpDesk = await prisma.service.findUniqueOrThrow({ where: { name: 'Help Desk' } });
    expect(helpDesk.description).toBe('Edited by an admin');
  });
});
