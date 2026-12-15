import { describe, expect, it } from 'vitest';
import {
  describeTarget,
  dnsConfigSchema,
  httpConfigSchema,
  ldapConfigSchema,
  monitorTypedConfigSchema,
  parseStatusRanges,
  pingConfigSchema,
  simulatedConfigSchema,
  tcpConfigSchema,
} from '../src/monitors.js';
import { workerEventSchema } from '../src/worker.js';

const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';

describe('parseStatusRanges', () => {
  it.each([
    ['200-399', [[200, 399]]],
    ['200', [[200, 200]]],
    [
      '200, 301-302 ,401',
      [
        [200, 200],
        [301, 302],
        [401, 401],
      ],
    ],
  ])('%s', (spec, expected) => {
    expect(parseStatusRanges(spec)).toEqual(expected);
  });

  it.each(['', 'abc', '99', '600', '399-200', '200-', '200;301', '2000'])('rejects %j', (spec) => {
    expect(parseStatusRanges(spec)).toBeNull();
  });
});

describe('httpConfigSchema', () => {
  it('fills defaults', () => {
    expect(httpConfigSchema.parse({ url: 'https://example.com' })).toEqual({
      url: 'https://example.com',
      method: 'GET',
      expectedStatus: '200-399',
      verifyTls: true,
    });
  });

  it.each([
    [{ url: 'ftp://example.com' }, 'url'],
    [{ url: 'not a url' }, 'url'],
    [{ url: 'https://x.test', method: 'POST' }, 'method'],
    [{ url: 'https://x.test', expectedStatus: '2xx' }, 'expectedStatus'],
    [{ url: 'https://x.test', caCert: 'hello' }, 'caCert'],
  ])('rejects %j on %s', (input, field) => {
    const result = httpConfigSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([field]);
  });

  it('accepts a PEM CA certificate', () => {
    expect(httpConfigSchema.parse({ url: 'https://x.test', caCert: PEM }).caCert).toBe(PEM);
  });
});

describe('tcpConfigSchema', () => {
  it('accepts host names, IPv4 and IPv6, and coerces the port', () => {
    expect(tcpConfigSchema.parse({ host: 'dc01.bayview.local', port: '636' }).port).toBe(636);
    expect(tcpConfigSchema.safeParse({ host: '10.10.10.10', port: 53 }).success).toBe(true);
    expect(tcpConfigSchema.safeParse({ host: '::1', port: 53 }).success).toBe(true);
  });

  it.each([
    { host: '', port: 80 },
    { host: 'has space', port: 80 },
    { host: 'x', port: 0 },
    { host: 'x', port: 70000 },
  ])('rejects %j', (input) => {
    expect(tcpConfigSchema.safeParse(input).success).toBe(false);
  });
});

describe('dnsConfigSchema', () => {
  it('defaults to an A record and needs a server IP', () => {
    expect(dnsConfigSchema.parse({ name: 'dc01.bayview.local', server: '10.10.10.10' })).toEqual({
      name: 'dc01.bayview.local',
      recordType: 'A',
      server: '10.10.10.10',
    });
    expect(dnsConfigSchema.safeParse({ name: 'x', server: 'dc01.bayview.local' }).success).toBe(
      false,
    );
    expect(
      dnsConfigSchema.safeParse({ name: 'x', server: '1.1.1.1', recordType: 'NS' }).success,
    ).toBe(false);
  });
});

describe('ldapConfigSchema', () => {
  const valid = {
    url: 'ldaps://dc01.bayview.local:636',
    bindDn: 'CN=svc-status,DC=bayview,DC=local',
  };

  it('accepts ldap:// and ldaps:// with optional search, servername and CA', () => {
    expect(ldapConfigSchema.safeParse(valid).success).toBe(true);
    expect(
      ldapConfigSchema.safeParse({
        ...valid,
        url: 'ldap://10.10.10.10',
        searchBase: 'DC=bayview,DC=local',
        searchFilter: '(sAMAccountName=svc-status)',
        tlsServername: 'dc01.bayview.local',
        caCert: PEM,
      }).success,
    ).toBe(true);
  });

  it('never has a password field (secrets live in secretEnc)', () => {
    const parsed = ldapConfigSchema.parse({ ...valid, bindPassword: 'hunter2' });
    expect(parsed).not.toHaveProperty('bindPassword');
  });

  it.each([
    { ...valid, url: 'https://dc01' },
    { ...valid, bindDn: '' },
  ])('rejects %j', (input) => {
    expect(ldapConfigSchema.safeParse(input).success).toBe(false);
  });
});

describe('ping and simulated', () => {
  it('ping needs a host', () => {
    expect(pingConfigSchema.safeParse({ host: '192.0.2.10' }).success).toBe(true);
    expect(pingConfigSchema.safeParse({}).success).toBe(false);
  });

  it('simulated defaults to healthy and bounds the probability', () => {
    expect(simulatedConfigSchema.parse({})).toEqual({ failureProbability: 0, forcedOutage: false });
    expect(simulatedConfigSchema.safeParse({ failureProbability: 1.5 }).success).toBe(false);
  });
});

describe('monitorTypedConfigSchema', () => {
  it('picks the config schema from the type', () => {
    const parsed = monitorTypedConfigSchema.parse({ type: 'TCP', config: { host: 'x', port: 1 } });
    expect(parsed).toEqual({ type: 'TCP', config: { host: 'x', port: 1 } });
    expect(
      monitorTypedConfigSchema.safeParse({ type: 'HTTP', config: { host: 'x', port: 1 } }).success,
    ).toBe(false);
  });
});

describe('workerEventSchema', () => {
  const id = '0193b5a0-0000-7000-8000-000000000000';
  it('accepts both event types and rejects unknown ones', () => {
    expect(
      workerEventSchema.safeParse({
        type: 'check.result',
        monitorId: id,
        ok: true,
        latencyMs: 12,
        checkedAt: '2026-12-15T12:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      workerEventSchema.safeParse({
        type: 'monitor.status',
        monitorId: id,
        from: 'UP',
        to: 'DOWN',
        at: '2026-12-15T12:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(workerEventSchema.safeParse({ type: 'other', monitorId: id }).success).toBe(false);
  });
});

describe('describeTarget', () => {
  it.each([
    [
      'HTTP',
      { url: 'https://helpdesk.bayview.local/login' },
      'https://helpdesk.bayview.local/login',
    ],
    ['HTTP', { url: 'http://x/', method: 'HEAD' }, 'HEAD http://x/'],
    ['TCP', { host: 'dc01.bayview.local', port: 88 }, 'dc01.bayview.local:88'],
    ['TCP', { host: '::1', port: 5432 }, '[::1]:5432'],
    [
      'DNS',
      { name: 'dc01.bayview.local', server: '10.10.10.10' },
      'A dc01.bayview.local @10.10.10.10',
    ],
    ['LDAP', { url: 'ldaps://dc01:636', bindDn: 'cn=x' }, 'ldaps://dc01:636'],
    ['PING', { host: '192.0.2.10' }, '192.0.2.10'],
    ['SIMULATED', {}, 'Simulated'],
    ['SIMULATED', { forcedOutage: true }, 'Simulated (forced outage)'],
    ['TCP', { host: 'x' }, '—'],
  ])('%s %o → %s', (type, config, expected) => {
    expect(describeTarget(type, config)).toBe(expected);
  });
});
