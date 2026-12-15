import { describe, expect, it } from 'vitest';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../src/auth/password.js';

describe('password hashing', () => {
  it('produces an argon2id hash with the OWASP parameters', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('never returns the plain password inside the hash', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).not.toContain('correct horse battery');
  });

  it('salts every hash, so the same password hashes differently', async () => {
    const [a, b] = await Promise.all([
      hashPassword('same-password!'),
      hashPassword('same-password!'),
    ]);
    expect(a).not.toEqual(b);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct horse battery');
    await expect(verifyPassword(hash, 'correct horse battery')).resolves.toBe(true);
    await expect(verifyPassword(hash, 'Correct horse battery')).resolves.toBe(false);
  });

  it('returns false instead of throwing on a malformed hash', async () => {
    await expect(verifyPassword('not-a-hash', 'anything')).resolves.toBe(false);
  });

  it('dummy verification always fails', async () => {
    await expect(verifyAgainstDummy('dummy-password-for-timing')).resolves.toBe(false);
  });
});
