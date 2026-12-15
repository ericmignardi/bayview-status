import { z } from 'zod';
import { incidentStatusSchema, roleSchema, serviceStatusSchema } from './enums.js';

// Demo mode (US-21). Everything here only matters when DEMO_MODE=true.

/**
 * The demo accounts. These are deliberately public: the sign-in page shows them in demo
 * mode, and the demo seed refuses to run unless DEMO_MODE=true, so they never exist in a
 * lab or production database. They are not secrets.
 */
export const DEMO_ACCOUNTS = [
  { role: 'ADMIN', name: 'Demo Admin', email: 'admin@demo.local', password: 'demo-admin' },
  { role: 'TECHNICIAN', name: 'Demo Technician', email: 'tech@demo.local', password: 'demo-tech' },
] as const satisfies readonly {
  role: z.infer<typeof roleSchema>;
  name: string;
  email: string;
  password: string;
}[];

/** AppSetting key written once by the demo seed, so running it again changes nothing. */
export const DEMO_SEEDED_KEY = 'demo.seededAt';

/** AppSetting key: serviceId → when "Simulate outage" was pressed (for "Outage simulated · 3 min"). */
export const DEMO_OUTAGES_KEY = 'demo.outages';
export const demoOutagesValueSchema = z.record(z.uuid(), z.iso.datetime());
export type DemoOutagesValue = z.infer<typeof demoOutagesValueSchema>;

/** GET /api/public/config: what the web app needs to know before anyone signs in. */
export const appConfigResponseSchema = z.strictObject({
  demoMode: z.boolean(),
  /** Only present in demo mode, for the sign-in page. */
  demoAccounts: z
    .array(z.strictObject({ role: roleSchema, email: z.string(), password: z.string() }))
    .optional(),
});
export type AppConfigResponse = z.infer<typeof appConfigResponseSchema>;

export const demoServiceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  groupName: z.string(),
  status: serviceStatusSchema,
  simulatedMonitors: z.number().int().nonnegative(),
  realMonitors: z.number().int().nonnegative(),
  /** Some of its simulated monitors are forced to fail right now. */
  outageActive: z.boolean(),
  outageStartedAt: z.iso.datetime().nullable(),
  openIncident: z
    .object({ id: z.uuid(), title: z.string(), status: incidentStatusSchema })
    .nullable(),
});
export type DemoService = z.infer<typeof demoServiceSchema>;

/** GET /api/demo/services: every service in status-page order. */
export const demoServicesResponseSchema = z.object({ services: z.array(demoServiceSchema) });
export type DemoServicesResponse = z.infer<typeof demoServicesResponseSchema>;
