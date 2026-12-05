import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const options = { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const dummyDigest = randomBytes(32);

export const unsetPassword = 'unset';
export const tokenPattern = /^[A-Za-z0-9_-]{43}$/u;
export const newToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest();

function derivePassword(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, options, (error, hash) => {
      if (error) reject(error);
      else resolve(hash);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await derivePassword(password, salt);
  return `scrypt-v1$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored?: string) {
  const match = /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{64})$/u.exec(
    stored ?? '',
  );
  const salt = match ? Buffer.from(match[1], 'hex') : dummySalt;
  const expected = match ? Buffer.from(match[2], 'hex') : dummyDigest;
  const matches = timingSafeEqual(
    await derivePassword(password, salt),
    expected,
  );
  return Boolean(match && matches);
}
