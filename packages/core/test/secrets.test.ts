import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, parseEncryptionKey } from '../src/crypto/secrets.js';

const key = randomBytes(32);

describe('secrets', () => {
  it('round-trips, including non-ASCII text', () => {
    const stored = encryptSecret('P@ssw0rd-é-🔑', key);
    expect(decryptSecret(stored, key)).toBe('P@ssw0rd-é-🔑');
  });

  it('stores IV + tag + ciphertext, never the plaintext, with a fresh IV each time', () => {
    const a = encryptSecret('hunter2-secret', key);
    const b = encryptSecret('hunter2-secret', key);
    expect(a.length).toBe(12 + 16 + 'hunter2-secret'.length);
    expect(a.toString('utf8')).not.toContain('hunter2');
    expect(a.subarray(0, 12).equals(b.subarray(0, 12))).toBe(false);
  });

  it('fails with the wrong key', () => {
    const stored = encryptSecret('secret', key);
    expect(() => decryptSecret(stored, randomBytes(32))).toThrow(/Could not decrypt/);
  });

  it('fails when the ciphertext is tampered with', () => {
    const stored = encryptSecret('secret', key);
    stored.writeUInt8(stored.readUInt8(stored.length - 1) ^ 0xff, stored.length - 1);
    expect(() => decryptSecret(stored, key)).toThrow(/Could not decrypt/);
  });

  it('rejects a value too short to contain an IV and tag', () => {
    expect(() => decryptSecret(Buffer.alloc(10), key)).toThrow(/too short/);
  });

  it('parses a 32-byte base64 key and rejects other lengths without echoing them', () => {
    expect(parseEncryptionKey(key.toString('base64'))).toEqual(key);
    const bad = randomBytes(16).toString('base64');
    expect(() => parseEncryptionKey(bad)).toThrow(/32 bytes/);
    try {
      parseEncryptionKey(bad);
    } catch (err) {
      expect((err as Error).message).not.toContain(bad);
    }
  });
});
