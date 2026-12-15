import type { Monitor, Prisma } from '@bayview/db';
import type { MonitorDto } from '@bayview/shared';

/**
 * The only place a Monitor row becomes JSON for the browser. `secretEnc` is reduced to a
 * boolean here, so no route can return the ciphertext (or anything derived from it) by
 * accident. Tests assert the bind password never appears in any GET response.
 */
export function toMonitorDto(m: Monitor): MonitorDto {
  return {
    id: m.id,
    serviceId: m.serviceId,
    name: m.name,
    type: m.type,
    intervalSec: m.intervalSec,
    timeoutSec: Math.round(m.timeoutMs / 1000),
    failureThreshold: m.failureThreshold,
    recoveryThreshold: m.recoveryThreshold,
    config: isJsonObject(m.config) ? m.config : {},
    hasSecret: m.secretEnc !== null,
    enabled: m.enabled,
    status: m.status,
    lastCheckedAt: m.lastCheckedAt?.toISOString() ?? null,
    lastStatusChangeAt: m.lastStatusChangeAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

function isJsonObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Plain JSON for a JSONB column: drops undefined values (Zod leaves optional keys out). */
export function toJsonObject(value: object): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
}

/**
 * JSON with object keys sorted, for comparing configs. Postgres JSONB doesn't keep key
 * order, so a plain JSON.stringify comparison would see changes that aren't there.
 */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}
