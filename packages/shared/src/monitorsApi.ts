import { z } from 'zod';
import { monitorStatusSchema, monitorTypeSchema } from './enums.js';
import {
  dnsConfigSchema,
  httpConfigSchema,
  ldapConfigSchema,
  pingConfigSchema,
  simulatedConfigSchema,
  tcpConfigSchema,
} from './monitors.js';

// Monitor API requests and responses (US-03, US-04, US-07). The per-type `config` schemas
// in monitors.ts are reused as-is, so the form, the API and the worker agree on them.

/** PRD US-03 ranges; the form shows them as hints. */
export const MONITOR_LIMITS = {
  intervalSec: { min: 20, max: 3600, default: 60 },
  timeoutSec: { min: 1, max: 30, default: 10 },
  threshold: { min: 1, max: 10, default: 2 },
} as const;

const intRange = (label: string, { min, max }: { min: number; max: number }) =>
  z.coerce
    .number({ message: `Enter a number of ${label}` })
    .int({ message: 'Use a whole number' })
    .min(min, { message: `Use ${min}–${max}` })
    .max(max, { message: `Use ${min}–${max}` });

const commonShape = {
  name: z
    .string()
    .trim()
    .min(1, { message: 'Enter a name' })
    .max(100, { message: 'Use 100 characters or fewer' }),
  serviceId: z.uuid({ message: 'Choose a service' }),
  intervalSec: intRange('seconds', MONITOR_LIMITS.intervalSec).default(
    MONITOR_LIMITS.intervalSec.default,
  ),
  timeoutSec: intRange('seconds', MONITOR_LIMITS.timeoutSec).default(
    MONITOR_LIMITS.timeoutSec.default,
  ),
  failureThreshold: intRange('checks', MONITOR_LIMITS.threshold).default(
    MONITOR_LIMITS.threshold.default,
  ),
  recoveryThreshold: intRange('checks', MONITOR_LIMITS.threshold).default(
    MONITOR_LIMITS.threshold.default,
  ),
  enabled: z.boolean().default(true),
};

/**
 * The LDAP bind password. Write-only: it is encrypted on save and never sent back. On edit,
 * blank or missing means "keep the saved one". Named `bindPassword` so log redaction covers it.
 */
export const bindPasswordSchema = z
  .string()
  .max(256, { message: 'Use 256 characters or fewer' })
  .optional();

/** One variant per monitor type: `type` + that type's `config` (+ the secret for LDAP). */
function typedVariants<Shape extends z.ZodRawShape>(shape: Shape) {
  return [
    z.object({ ...shape, type: z.literal('HTTP'), config: httpConfigSchema }),
    z.object({ ...shape, type: z.literal('TCP'), config: tcpConfigSchema }),
    z.object({ ...shape, type: z.literal('DNS'), config: dnsConfigSchema }),
    z.object({
      ...shape,
      type: z.literal('LDAP'),
      config: ldapConfigSchema,
      bindPassword: bindPasswordSchema,
    }),
    z.object({ ...shape, type: z.literal('PING'), config: pingConfigSchema }),
    z.object({ ...shape, type: z.literal('SIMULATED'), config: simulatedConfigSchema }),
  ] as const;
}

const timeoutBelowInterval = (
  value: { timeoutSec: number; intervalSec: number },
  ctx: z.core.$RefinementCtx,
) => {
  if (value.timeoutSec >= value.intervalSec) {
    ctx.addIssue({
      code: 'custom',
      path: ['timeoutSec'],
      message: 'The timeout must be shorter than the interval',
    });
  }
};

/**
 * POST /api/monitors and PUT /api/monitors/:id. The API also requires a bind password when
 * an LDAP monitor has none saved yet (a new monitor, or one switched to LDAP).
 */
export const monitorRequestSchema = z
  .discriminatedUnion('type', typedVariants(commonShape))
  .superRefine(timeoutBelowInterval);
export type MonitorRequest = z.infer<typeof monitorRequestSchema>;
/** What the form builds before defaults are applied. */
export type MonitorRequestInput = z.input<typeof monitorRequestSchema>;

/**
 * POST /api/monitors/test ("Test now", US-04): runs the check once from the server and
 * stores nothing. `monitorId` lets an edit form test with the saved bind password.
 */
export const testMonitorRequestSchema = z.discriminatedUnion(
  'type',
  typedVariants({
    timeoutSec: commonShape.timeoutSec,
    monitorId: z.uuid().optional(),
  }),
);
export type TestMonitorRequest = z.infer<typeof testMonitorRequestSchema>;

export const testMonitorResponseSchema = z.object({
  ok: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  message: z.string(),
  /** Driver details: resolved records, certificate dates, LDAP stage… Never secrets. */
  details: z.record(z.string(), z.unknown()),
});
export type TestMonitorResponse = z.infer<typeof testMonitorResponseSchema>;

/** DELETE /api/monitors/:id: the admin must type the monitor's name (US-07). */
export const deleteMonitorRequestSchema = z.object({
  confirmName: z.string().max(200),
});
export type DeleteMonitorRequest = z.infer<typeof deleteMonitorRequestSchema>;

/** A monitor as staff see it. Never contains the secret, only whether one is saved. */
export const monitorDtoSchema = z.object({
  id: z.uuid(),
  serviceId: z.uuid(),
  name: z.string(),
  type: monitorTypeSchema,
  intervalSec: z.number().int(),
  timeoutSec: z.number().int(),
  failureThreshold: z.number().int(),
  recoveryThreshold: z.number().int(),
  /** Type-specific settings as stored; parse with the type's config schema to edit. */
  config: z.record(z.string(), z.unknown()),
  /** True when a bind password is saved ("•••• saved; leave blank to keep"). */
  hasSecret: z.boolean(),
  enabled: z.boolean(),
  status: monitorStatusSchema,
  lastCheckedAt: z.iso.datetime().nullable(),
  lastStatusChangeAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MonitorDto = z.infer<typeof monitorDtoSchema>;

export const monitorResponseSchema = z.object({ monitor: monitorDtoSchema });
export type MonitorResponse = z.infer<typeof monitorResponseSchema>;
