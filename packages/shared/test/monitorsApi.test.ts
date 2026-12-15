import { describe, expect, it } from 'vitest';
import { fieldErrorsFromZod } from '../src/api.js';
import { monitorRequestSchema, testMonitorRequestSchema } from '../src/monitorsApi.js';
import { reorderRequestSchema, serviceRequestSchema } from '../src/services.js';

const SERVICE_ID = '0193a3c4-0000-7000-8000-000000000001';
const base = { name: 'Web', serviceId: SERVICE_ID };

function errorsOf(input: unknown) {
  const result = monitorRequestSchema.safeParse(input);
  if (result.success) throw new Error('expected a validation error');
  return fieldErrorsFromZod(result.error);
}

describe('monitorRequestSchema', () => {
  it('applies the PRD defaults', () => {
    const parsed = monitorRequestSchema.parse({
      ...base,
      type: 'TCP',
      config: { host: 'db', port: '5432' },
    });
    expect(parsed).toMatchObject({
      intervalSec: 60,
      timeoutSec: 10,
      failureThreshold: 2,
      recoveryThreshold: 2,
      enabled: true,
      config: { host: 'db', port: 5432 },
    });
  });

  it.each([
    ['HTTP', { url: 'ftp://x' }, 'config.url'],
    ['TCP', { host: 'db', port: 70000 }, 'config.port'],
    ['DNS', { name: 'dc01.bayview.local', server: 'not-an-ip' }, 'config.server'],
    ['LDAP', { url: 'https://dc01', bindDn: 'cn=x' }, 'config.url'],
    ['PING', { host: '-t' }, 'config.host'],
    ['SIMULATED', { failureProbability: 2 }, 'config.failureProbability'],
  ])('%s: reports the bad field with a dotted path', (type, config, key) => {
    expect(errorsOf({ ...base, type, config })).toHaveProperty([key]);
  });

  it.each([
    ['intervalSec', 19],
    ['intervalSec', 3601],
    ['timeoutSec', 0],
    ['timeoutSec', 31],
    ['failureThreshold', 0],
    ['recoveryThreshold', 11],
  ])('rejects %s = %i', (field, value) => {
    const fields = errorsOf({
      ...base,
      type: 'PING',
      config: { host: 'fw01' },
      [field]: value,
    });
    expect(fields[field]).toEqual([expect.stringMatching(/^Use \d+–\d+$/)]);
  });

  it('requires the timeout to be shorter than the interval', () => {
    expect(
      errorsOf({
        ...base,
        type: 'PING',
        config: { host: 'fw01' },
        intervalSec: 20,
        timeoutSec: 20,
      }),
    ).toEqual({ timeoutSec: ['The timeout must be shorter than the interval'] });
  });

  it('rejects an unknown type', () => {
    expect(errorsOf({ ...base, type: 'SNMP', config: {} })).toHaveProperty(['type']);
  });

  it('keeps the bind password for LDAP only', () => {
    const ldap = monitorRequestSchema.parse({
      ...base,
      type: 'LDAP',
      config: { url: 'ldaps://dc01.bayview.local:636', bindDn: 'cn=svc-status' },
      bindPassword: 'hunter2hunter2',
    });
    expect(ldap).toHaveProperty('bindPassword', 'hunter2hunter2');
    const tcp = monitorRequestSchema.parse({
      ...base,
      type: 'TCP',
      config: { host: 'db', port: 1 },
      bindPassword: 'ignored',
    });
    expect(tcp).not.toHaveProperty('bindPassword');
  });
});

describe('testMonitorRequestSchema', () => {
  it('needs only the type, config and timeout', () => {
    expect(
      testMonitorRequestSchema.parse({ type: 'DNS', config: { name: 'a.b', server: '1.1.1.1' } }),
    ).toMatchObject({ timeoutSec: 10, config: { recordType: 'A' } });
  });
});

describe('service schemas', () => {
  it('defaults description and public flag', () => {
    expect(serviceRequestSchema.parse({ groupId: SERVICE_ID, name: ' Help Desk ' })).toEqual({
      groupId: SERVICE_ID,
      name: 'Help Desk',
      description: '',
      isPublic: true,
    });
  });

  it('rejects duplicate ids in a reorder', () => {
    expect(reorderRequestSchema.safeParse({ ids: [SERVICE_ID, SERVICE_ID] }).success).toBe(false);
  });
});
