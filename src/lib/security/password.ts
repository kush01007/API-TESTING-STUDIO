/** Purpose: Hashes and verifies account passwords using Node's asynchronous scrypt. */

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const parameters = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const size = 64;
const format = /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{128})$/;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, size, parameters, (error, hash) => error ? reject(error) : resolve(hash));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `scrypt-v1$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, storedHash?: string | null) {
  const match = storedHash?.match(format);
  // Unknown and legacy accounts perform the same expensive work as a failed password check.
  const salt = match ? Buffer.from(match[1], "hex") : Buffer.alloc(16);
  const expected = match ? Buffer.from(match[2], "hex") : Buffer.alloc(size);
  const equal = timingSafeEqual(await derive(password, salt), expected);
  return Boolean(match) && equal;
}
