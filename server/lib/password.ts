import { hash, verify } from '@node-rs/argon2';
import { randomInt } from 'node:crypto';

// argon2id is the default algorithm of @node-rs/argon2
export const hashPassword = (pw: string) => hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const verifyPassword = async (hashed: string, pw: string) => {
  try { return await verify(hashed, pw); } catch { return false; }
};

const CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
export function generateTempPassword(len = 12): string {
  return Array.from({ length: len }, () => CHARS[randomInt(CHARS.length)]).join('');
}
