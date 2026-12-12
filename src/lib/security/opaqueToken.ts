/** Purpose: Generates high-entropy account tokens and hashes them for database lookup. */

import { createHash, randomBytes } from "node:crypto";

export function newOpaqueToken() {
  return randomBytes(32).toString("base64url");
}

export function hashOpaqueToken(token: unknown) {
  if (typeof token !== "string" || !/^[\w-]{43}$/.test(token)) return null;
  return createHash("sha256").update(token).digest("hex");
}
