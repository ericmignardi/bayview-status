import type { Server } from 'node:net';
import { ldapConfigSchema, type LdapConfig } from '@bayview/shared';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ldapDriver } from '../../src/drivers/ldap.js';
import { close, closedPort, listen, makeTestCert, neverAborted } from '../helpers.js';
import { createFakeLdapServer, type FakeLdapOptions } from '../ldapServer.js';

const BIND_DN = 'CN=svc-status,OU=Service Accounts,DC=bayview,DC=local';
const AD_52E =
  '80090308: LdapErr: DSID-0C09044E, comment: AcceptSecurityContext error, data 52e, v4563';

let servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.map(close));
  servers = [];
});

async function start(options: FakeLdapOptions = {}): Promise<number> {
  const server = createFakeLdapServer(options);
  servers.push(server);
  return listen(server);
}

const config = (input: Partial<LdapConfig> & { url: string }): LdapConfig =>
  ldapConfigSchema.parse({ bindDn: BIND_DN, ...input });
const run = (c: LdapConfig, secret: string | null = 'correct-horse') =>
  ldapDriver(c, secret, 3_000, neverAborted());

describe('ldapDriver over ldap://', () => {
  it('binds as the service account', async () => {
    const port = await start();
    const r = await run(config({ url: `ldap://127.0.0.1:${port}` }));
    expect(r).toMatchObject({ ok: true, message: 'Bind OK', details: { stage: 'bind' } });
    expect(r.details.tls).toBeUndefined();
  });

  it('reports a bind failure with the server diagnostic (AD data 52e)', async () => {
    const port = await start({ bindResult: 49, bindDiagnostic: AD_52E });
    const r = await run(config({ url: `ldap://127.0.0.1:${port}` }));
    expect(r.ok).toBe(false);
    expect(r.details.stage).toBe('bind');
    expect(r.message).toMatch(/^Bind failed: .*data 52e.*\(LDAP result 49\)$/);
    expect(r.message).not.toContain('correct-horse');
  });

  it('fails at the bind stage without a saved password', async () => {
    const r = await run(config({ url: 'ldap://127.0.0.1:1' }), null);
    expect(r).toMatchObject({
      ok: false,
      message: 'No bind password saved',
      details: { stage: 'bind' },
    });
  });

  it('fails at the connect stage when nothing is listening', async () => {
    const r = await run(config({ url: `ldap://127.0.0.1:${await closedPort()}` }));
    expect(r).toMatchObject({ ok: false, details: { stage: 'connect' } });
    expect(r.message).toMatch(/ECONNREFUSED/);
  });

  describe('search', () => {
    const searchConfig = (port: number, filter?: string) =>
      config({
        url: `ldap://127.0.0.1:${port}`,
        searchBase: 'DC=bayview,DC=local',
        ...(filter ? { searchFilter: filter } : {}),
      });

    it('passes when the search finds entries', async () => {
      const port = await start({ searchEntries: 2 });
      const r = await run(searchConfig(port, '(sAMAccountName=svc-status)'));
      expect(r).toMatchObject({
        ok: true,
        message: 'Bind OK, search found 2',
        details: { stage: 'search', searchEntries: 2 },
      });
    });

    it('fails when the search finds nothing', async () => {
      const port = await start({ searchEntries: 0 });
      const r = await run(searchConfig(port));
      expect(r).toMatchObject({
        ok: false,
        message: 'Search returned no entries',
        details: { stage: 'search' },
      });
    });

    it('treats "size limit exceeded" as found', async () => {
      const port = await start({ searchEntries: 5, searchResult: 4 });
      const r = await run(searchConfig(port, '(objectClass=user)'));
      expect(r).toMatchObject({
        ok: true,
        message: 'Bind OK, search found 5+',
        details: { searchEntries: 5 },
      });
    });

    it('fails on a search error such as a missing base DN', async () => {
      const port = await start({ searchResult: 32 });
      const r = await run(searchConfig(port));
      expect(r).toMatchObject({ ok: false, details: { stage: 'search' } });
      expect(r.message).toMatch(/^Search failed: .*\(LDAP result 32\)$/);
    });
  });
});

describe('ldapDriver over ldaps://', () => {
  let tls: { cert: string; key: string };
  beforeAll(async () => {
    tls = await makeTestCert();
  });

  it('fails at the TLS stage when the certificate is not trusted', async () => {
    const port = await start({ tls });
    const r = await run(config({ url: `ldaps://localhost:${port}` }));
    expect(r).toMatchObject({ ok: false, details: { stage: 'tls' } });
    expect(r.message).toMatch(/TLS certificate/);
  });

  it('trusts the uploaded CA, binds, and records the certificate expiry', async () => {
    const port = await start({ tls });
    const r = await run(config({ url: `ldaps://localhost:${port}`, caCert: tls.cert }));
    expect(r).toMatchObject({
      ok: true,
      details: { stage: 'bind', tls: { subject: 'localhost' } },
    });
    expect(typeof (r.details.tls as { validTo: unknown }).validTo).toBe('string');
  });

  it('uses the TLS servername override when connecting by IP', async () => {
    const port = await start({ tls });
    const good = await run(
      config({ url: `ldaps://127.0.0.1:${port}`, caCert: tls.cert, tlsServername: 'localhost' }),
    );
    expect(good.ok).toBe(true);

    const bad = await run(
      config({
        url: `ldaps://127.0.0.1:${port}`,
        caCert: tls.cert,
        tlsServername: 'dc01.bayview.local',
      }),
    );
    expect(bad).toMatchObject({ ok: false, details: { stage: 'tls' } });
    expect(bad.message).toMatch(/does not match/);
  });

  it('tells a TLS success + bind failure apart from a TLS failure (DRILL-04)', async () => {
    const port = await start({ tls, bindResult: 49, bindDiagnostic: AD_52E });
    const r = await run(config({ url: `ldaps://localhost:${port}`, caCert: tls.cert }));
    expect(r).toMatchObject({ ok: false, details: { stage: 'bind' } });
    expect(r.details.tls).toBeDefined(); // the handshake worked, so the cert was recorded
  });
});
