import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// AES-256-GCM for secrets stored in the database (LDAP bind passwords, Discord webhook URLs).
// Stored layout: IV (12 bytes) | auth tag (16 bytes) | ciphertext. GCM is authenticated, so
// a tampered value or a wrong key fails to decrypt instead of returning garbage.

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Turns `APP_ENCRYPTION_KEY` (32 bytes, base64) into a key. Throws without echoing the value. */
export function parseEncryptionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error('APP_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  }
  return key;
}

export function encryptSecret(plaintext: string, key: Buffer): Buffer<ArrayBuffer> {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

/** Throws if the value was tampered with or was encrypted with another key. */
export function decryptSecret(stored: Uint8Array, key: Buffer): string {
  const buf = Buffer.from(stored);
  if (buf.length < IV_BYTES + TAG_BYTES) throw new Error('Encrypted secret is too short');
  const iv = buf.subarray(0, IV_BYTES);
  const tag = buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([
      decipher.update(buf.subarray(IV_BYTES + TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // Node's message is generic anyway; make it explicit and never include the data.
    throw new Error('Could not decrypt secret (wrong APP_ENCRYPTION_KEY or corrupted value)');
  }
}
