import { dnsConfigSchema, type DnsConfig } from '@bayview/shared';
import { describe, expect, it, vi } from 'vitest';
import { createDnsDriver, type DnsResolver } from '../../src/drivers/dns.js';
import { neverAborted } from '../helpers.js';

const dnsError = (code: string) => Object.assign(new Error(`query ${code}`), { code });

/** A fake resolver: answers from a table keyed by "TYPE name". */
function fakeResolver(answers: Record<string, unknown>) {
  const answer = (type: string) => (name: string) => {
    const value = answers[`${type} ${name}`];
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value ?? []);
  };
  const fake = {
    setServers: vi.fn(),
    cancel: vi.fn(),
    resolve4: vi.fn<(name: string) => Promise<unknown>>(answer('A')),
    resolve6: answer('AAAA'),
    resolveCname: answer('CNAME'),
    resolveMx: answer('MX'),
    resolveSrv: answer('SRV'),
    resolveTxt: answer('TXT'),
  };
  // Node's Resolver methods are overloaded (e.g. resolve4 with { ttl: true }); the fake only
  // implements the plain form the driver calls, so it is cast through unknown.
  return Object.assign(fake, { asResolver: () => fake as unknown as DnsResolver });
}

const config = (input: Partial<DnsConfig>): DnsConfig =>
  dnsConfigSchema.parse({ name: 'dc01.bayview.local', server: '10.10.10.10', ...input });

describe('dnsDriver', () => {
  it('asks the configured server and returns the answers', async () => {
    const resolver = fakeResolver({ 'A dc01.bayview.local': ['10.10.10.10'] });
    const driver = createDnsDriver(() => resolver.asResolver());
    const r = await driver(config({}), null, 2_000, neverAborted());
    expect(resolver.setServers).toHaveBeenCalledWith(['10.10.10.10']);
    expect(r).toMatchObject({
      ok: true,
      message: 'A 10.10.10.10',
      details: { server: '10.10.10.10', recordType: 'A', answers: ['10.10.10.10'] },
    });
  });

  it('checks the expected value, case-insensitive and ignoring a trailing dot', async () => {
    const resolver = fakeResolver({ 'CNAME help.bayview.local': ['DC01.Bayview.Local.'] });
    const driver = createDnsDriver(() => resolver.asResolver());
    const good = await driver(
      config({ name: 'help.bayview.local', recordType: 'CNAME', expected: 'dc01.bayview.local' }),
      null,
      2_000,
      neverAborted(),
    );
    expect(good.ok).toBe(true);

    const bad = await driver(
      config({ name: 'help.bayview.local', recordType: 'CNAME', expected: 'web01.bayview.local' }),
      null,
      2_000,
      neverAborted(),
    );
    expect(bad).toMatchObject({
      ok: false,
      message: 'Expected web01.bayview.local, got DC01.Bayview.Local.',
    });
  });

  it.each([
    ['AAAA', ['::1'], '::1'],
    ['MX', [{ priority: 10, exchange: 'mail.bayview.local' }], '10 mail.bayview.local'],
    [
      'SRV',
      [{ priority: 0, weight: 100, port: 389, name: 'dc01.bayview.local' }],
      '0 100 389 dc01.bayview.local',
    ],
    ['TXT', [['v=spf1 ', '-all']], 'v=spf1 -all'],
  ] as const)('formats %s answers as strings', async (recordType, raw, expected) => {
    const resolver = fakeResolver({ [`${recordType} x.bayview.local`]: raw });
    const r = await createDnsDriver(() => resolver.asResolver())(
      config({ name: 'x.bayview.local', recordType }),
      null,
      2_000,
      neverAborted(),
    );
    expect(r).toMatchObject({ ok: true, details: { answers: [expected] } });
  });

  it('fails when there are no records', async () => {
    const r = await createDnsDriver(() => fakeResolver({}).asResolver())(
      config({}),
      null,
      2_000,
      neverAborted(),
    );
    expect(r).toMatchObject({ ok: false, message: 'No A records' });
  });

  it.each([
    ['ENOTFOUND', 'Host or record not found (ENOTFOUND)'],
    ['ETIMEOUT', 'DNS query timed out (ETIMEOUT)'],
    ['ECONNREFUSED', 'Connection refused (ECONNREFUSED)'],
  ])('turns %s into a readable failure', async (code, message) => {
    const resolver = fakeResolver({ 'A dc01.bayview.local': dnsError(code) });
    const r = await createDnsDriver(() => resolver.asResolver())(
      config({}),
      null,
      2_000,
      neverAborted(),
    );
    expect(r).toMatchObject({ ok: false, message, details: { answers: [] } });
  });

  it('cancels the query when the signal aborts', async () => {
    // Like node's Resolver: a pending query rejects with ECANCELLED when cancel() is called.
    let reject: (err: Error) => void = () => undefined;
    const resolver = fakeResolver({});
    resolver.resolve4.mockImplementation(() => new Promise((_resolve, r) => (reject = r)));
    resolver.cancel.mockImplementation(() => reject(dnsError('ECANCELLED')));

    const controller = new AbortController();
    const pending = createDnsDriver(() => resolver.asResolver())(
      config({}),
      null,
      2_000,
      controller.signal,
    );
    controller.abort();
    const r = await pending;
    expect(resolver.cancel).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ ok: false, message: 'DNS query cancelled (ECANCELLED)' });
  });

  it('uses a real resolver by default (no DNS server on 127.0.0.1 → failure)', async () => {
    const { dnsDriver } = await import('../../src/drivers/dns.js');
    const r = await dnsDriver(config({ server: '127.0.0.1' }), null, 500, neverAborted());
    expect(r.ok).toBe(false);
  });
});
