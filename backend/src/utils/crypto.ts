import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/** URL-safe random secret (256 bits) for refresh and reset tokens. */
export const randomToken = () => randomBytes(32).toString('base64url');

/** Tokens are stored only as SHA-256 hashes; a database leak does not expose usable tokens. */
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * Password hashing with scrypt (OWASP Password Storage Cheat Sheet: N=2^15, r=8, p=3).
 * scrypt runs on libuv's thread pool, so hashing never blocks the event loop the way a
 * pure-JS bcrypt does under concurrent logins.
 * Stored format: scrypt$<N>$<r>$<p>$<salt b64>$<hash b64>
 */
const PARAMS = { N: 2 ** 15, r: 8, p: 3 };
const KEY_LEN = 64;
const MAXMEM = 64 * 1024 * 1024;

function scrypt(password: string, salt: Buffer, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password.normalize('NFKC'), salt, KEY_LEN, { ...opts, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hashB64, 'base64');
  if (expected.length !== KEY_LEN) return false;
  try {
    const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), { N: Number(n), r: Number(r), p: Number(p) });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Compared against when the email is unknown, so response time doesn't reveal which emails exist. */
let dummyHash: Promise<string> | undefined;
export const getDummyHash = () => (dummyHash ??= hashPassword('timing-equaliser-not-a-real-password'));
