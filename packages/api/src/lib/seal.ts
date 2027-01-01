/**
 * Sealing small private things before they are kept (ruling 108): the bank details somebody gives
 * for their referral earnings. AES-256-GCM, with a key from the environment that is never in the
 * repository or the database, so a copy of the database alone tells nobody anything. Each is tied
 * to the account it belongs to: moved to another account's row, it will not open.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';

/** The 32 bytes of a key given as base64, or null when it is missing or not a key at all. */
export function sealingKey(value: string | undefined): Buffer | null {
  if (!value) return null;
  const given = value.trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(given)) return null;
  const key = Buffer.from(given, 'base64');
  return key.length === 32 ? key : null;
}

export function seal(key: Buffer, owner: string, text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(owner, 'utf8'));
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), sealed]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

/** What was sealed, or null when the key or the account is not the one it was sealed with. */
export function unseal(key: Buffer, owner: string, sealed: string): string | null {
  const [version, iv, tag, body] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || !body) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(owner, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(body, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}
