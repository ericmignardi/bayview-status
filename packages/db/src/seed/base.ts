import { hashPassword } from '@bayview/core';
import type { PrismaClient } from '../generated/prisma/client.js';

/** The Bayview groups and services from docs/design/Admin-Services.dc.html. */
export const BAYVIEW_SERVICE_GROUPS = [
  {
    name: 'Sign-in & Network',
    services: [
      { name: 'Sign-in & Accounts', description: 'Signing in to Windows, shared drives and email' },
      { name: 'Network & DNS', description: 'Reaching office systems by name' },
    ],
  },
  {
    name: 'Office Systems',
    services: [
      { name: 'Help Desk', description: 'The IT help desk portal for tickets' },
      { name: 'Asset Management', description: 'Equipment and laptop tracking' },
    ],
  },
  {
    name: 'Remote Access',
    services: [{ name: 'Remote Access (VPN)', description: 'Connecting from home' }],
  },
] as const;

export interface SeedBaseOptions {
  adminEmail: string;
  adminPassword: string;
}

export interface SeedBaseResult {
  adminCreated: boolean;
  groupsCreated: number;
  servicesCreated: number;
}

/**
 * Idempotent base seed: the first admin and the Bayview services.
 * It only creates what's missing. It never resets the admin's password or overwrites
 * services an admin has since edited, so it's safe to run again.
 */
export async function seedBase(
  prisma: PrismaClient,
  options: SeedBaseOptions,
): Promise<SeedBaseResult> {
  const email = options.adminEmail.trim().toLowerCase();
  let adminCreated = false;
  if (!(await prisma.user.findUnique({ where: { email } }))) {
    await prisma.user.create({
      data: {
        email,
        name: 'IT Admin',
        role: 'ADMIN',
        passwordHash: await hashPassword(options.adminPassword),
      },
    });
    adminCreated = true;
  }

  return { adminCreated, ...(await seedServices(prisma)) };
}

/** Creates any missing Bayview group or service (shared by the base and demo seeds). */
export async function seedServices(
  prisma: Pick<PrismaClient, 'serviceGroup' | 'service'>,
): Promise<{ groupsCreated: number; servicesCreated: number }> {
  let groupsCreated = 0;
  let servicesCreated = 0;
  for (const [groupIndex, group] of BAYVIEW_SERVICE_GROUPS.entries()) {
    let groupRow = await prisma.serviceGroup.findUnique({ where: { name: group.name } });
    if (!groupRow) {
      groupRow = await prisma.serviceGroup.create({
        data: { name: group.name, sortOrder: groupIndex },
      });
      groupsCreated++;
    }
    for (const [serviceIndex, service] of group.services.entries()) {
      if (await prisma.service.findUnique({ where: { name: service.name } })) continue;
      await prisma.service.create({
        data: { ...service, groupId: groupRow.id, sortOrder: serviceIndex, isPublic: true },
      });
      servicesCreated++;
    }
  }

  return { groupsCreated, servicesCreated };
}
