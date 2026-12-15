import { z } from 'zod';

// Type-specific monitor settings (PRD US-03), stored in Monitor.config (JSONB).
// Secrets (the LDAP bind password) are never part of config: they live encrypted in
// Monitor.secretEnc. The worker parses config with these schemas before every check, and
// the Phase 3 API and monitor form will validate with the same ones.

/** A host name or an IPv4/IPv6 address. */
export const hostSchema = z
  .string()
  .trim()
  .min(1, { message: 'Enter a host name or IP address' })
  .max(253)
  .refine((v) => z.hostname().safeParse(v).success || z.ipv6().safeParse(v).success, {
    message: 'Enter a valid host name or IP address',
  });

/** PEM text of one or more CA certificates (public data, not a secret). */
export const caCertSchema = z
  .string()
  .trim()
  .max(20_000, { message: 'Certificate is too large' })
  .refine((v) => v.startsWith('-----BEGIN CERTIFICATE-----'), {
    message: 'Paste a PEM certificate (starts with -----BEGIN CERTIFICATE-----)',
  });

/**
 * Parses an expected-status spec such as "200-399" or "200,301-302,401" into inclusive
 * ranges. Returns null if the spec is invalid (codes must be 100–599, low ≤ high).
 */
export function parseStatusRanges(spec: string): [number, number][] | null {
  const ranges: [number, number][] = [];
  for (const part of spec.split(',')) {
    const match = /^\s*(\d{3})\s*(?:-\s*(\d{3})\s*)?$/.exec(part);
    if (!match) return null;
    const low = Number(match[1]);
    const high = match[2] === undefined ? low : Number(match[2]);
    if (low < 100 || high > 599 || low > high) return null;
    ranges.push([low, high]);
  }
  return ranges;
}

export const httpConfigSchema = z.object({
  url: z.url({ protocol: /^https?$/, message: 'Enter an http:// or https:// URL' }),
  method: z.enum(['GET', 'HEAD']).default('GET'),
  expectedStatus: z
    .string()
    .trim()
    .default('200-399')
    .refine((v) => parseStatusRanges(v) !== null, {
      message: 'Use status codes or ranges, e.g. 200-399 or 200,301',
    }),
  /** The response body must contain this text (GET only). */
  keyword: z.string().trim().min(1).max(200).optional(),
  verifyTls: z.boolean().default(true),
  caCert: caCertSchema.optional(),
});
export type HttpConfig = z.infer<typeof httpConfigSchema>;

export const tcpConfigSchema = z.object({
  host: hostSchema,
  port: z.coerce.number().int().min(1).max(65535, { message: 'Port must be 1–65535' }),
});
export type TcpConfig = z.infer<typeof tcpConfigSchema>;

export const dnsRecordTypeSchema = z.enum(['A', 'AAAA', 'CNAME', 'MX', 'SRV', 'TXT']);
export type DnsRecordType = z.infer<typeof dnsRecordTypeSchema>;

export const dnsConfigSchema = z.object({
  name: z.string().trim().min(1, { message: 'Enter a record name' }).max(253),
  recordType: dnsRecordTypeSchema.default('A'),
  /** The DNS server to ask (e.g. the domain controller), not the OS resolver. */
  server: z.union([z.ipv4(), z.ipv6()], { message: 'Enter the DNS server IP address' }),
  /** If set, one of the answers must equal this (case-insensitive). */
  expected: z.string().trim().min(1).max(253).optional(),
});
export type DnsConfig = z.infer<typeof dnsConfigSchema>;

export const ldapConfigSchema = z.object({
  url: z.url({ protocol: /^ldaps?$/, message: 'Enter an ldap:// or ldaps:// URL' }),
  bindDn: z.string().trim().min(1, { message: 'Enter the bind DN' }).max(500),
  /** Optional search after the bind; both or neither. */
  searchBase: z.string().trim().min(1).max(500).optional(),
  searchFilter: z.string().trim().min(1).max(500).optional(),
  /** Certificate name to expect when it differs from the URL's host (e.g. connecting by IP). */
  tlsServername: z.hostname().optional(),
  caCert: caCertSchema.optional(),
});
export type LdapConfig = z.infer<typeof ldapConfigSchema>;

export const pingConfigSchema = z.object({ host: hostSchema });
export type PingConfig = z.infer<typeof pingConfigSchema>;

/** Demo mode only. */
export const simulatedConfigSchema = z.object({
  /** Chance (0–1) that any one check fails. */
  failureProbability: z.number().min(0).max(1).default(0),
  /** Set by "Simulate outage": every check fails until cleared. */
  forcedOutage: z.boolean().default(false),
});
export type SimulatedConfig = z.infer<typeof simulatedConfigSchema>;

/** A monitor's type together with its parsed config, so code can switch on `type`. */
export const monitorTypedConfigSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('HTTP'), config: httpConfigSchema }),
  z.object({ type: z.literal('TCP'), config: tcpConfigSchema }),
  z.object({ type: z.literal('DNS'), config: dnsConfigSchema }),
  z.object({ type: z.literal('LDAP'), config: ldapConfigSchema }),
  z.object({ type: z.literal('PING'), config: pingConfigSchema }),
  z.object({ type: z.literal('SIMULATED'), config: simulatedConfigSchema }),
]);
export type MonitorTypedConfig = z.infer<typeof monitorTypedConfigSchema>;

/**
 * A one-line summary of what a monitor checks, for staff screens (dashboard "Target"):
 * `https://helpdesk/login`, `dc01:636`, `A dc01.bayview.local @10.10.10.10`. Staff only:
 * public pages never show targets. Returns "—" if the stored config doesn't parse.
 */
export function describeTarget(type: string, config: unknown): string {
  const parsed = monitorTypedConfigSchema.safeParse({ type, config });
  if (!parsed.success) return '—';
  const t = parsed.data;
  switch (t.type) {
    case 'HTTP':
      return t.config.method === 'GET' ? t.config.url : `${t.config.method} ${t.config.url}`;
    case 'TCP':
      return `${t.config.host.includes(':') ? `[${t.config.host}]` : t.config.host}:${t.config.port}`;
    case 'DNS':
      return `${t.config.recordType} ${t.config.name} @${t.config.server}`;
    case 'LDAP':
      return t.config.url;
    case 'PING':
      return t.config.host;
    case 'SIMULATED':
      return t.config.forcedOutage ? 'Simulated (forced outage)' : 'Simulated';
  }
}
