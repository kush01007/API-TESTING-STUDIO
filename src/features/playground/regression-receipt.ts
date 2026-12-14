/** Purpose: Authenticates redacted sandbox snapshots before they may be stored as durable evidence. */

import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { HttpRequest } from "@/engine/types/request.types";
import type { HttpResponse } from "@/engine/types/response.types";
import { environmentHeader, environmentRevisionHeader } from "@/features/workspace/environment-data";

const slot = Symbol.for("studio.regression-receipt-key");
const shared = globalThis as typeof globalThis & { [slot]?: Buffer };
const secret = shared[slot] ??= randomBytes(32);
const mac = (value: unknown) => createHmac("sha256", secret).update(JSON.stringify(value)).digest("hex");
const lifetime = 60 * 60 * 1000;

export function executionFingerprint(request: Request, resolved: HttpRequest) {
  // A digest can be compared after restart. Only the short-lived receipt uses the in-process key.
  const { url, method, body, headers, auth, timeoutMs, payload, cookies } = resolved;
  return createHmac("sha256", process.env.STUDIO_ENVIRONMENT_KEY || process.env.DATABASE_URL || secret)
    .update(JSON.stringify([url, method, body, headers, auth, timeoutMs, request.headers.get(environmentHeader), request.headers.get(environmentRevisionHeader),
      ...(payload || cookies?.length ? [payload, cookies] : [])])).digest("hex");
}

export function signSnapshot(user: string, workspace: string, fingerprint: string, snapshot: HttpResponse) {
  const at = Date.now();
  return `${at}.${fingerprint}.${mac([user, workspace, at, fingerprint, snapshot])}`;
}

export function verifiedSnapshot(user: string, workspace: string, receipt: unknown, snapshot: HttpResponse) {
  if (typeof receipt !== "string" || !/^\d{13}\.[a-f0-9]{64}\.[a-f0-9]{64}$/.test(receipt)) return;
  const [at, fingerprint, signature] = receipt.split(".");
  if (Date.now() - Number(at) > lifetime || Number(at) > Date.now()) return;
  const expected = mac([user, workspace, Number(at), fingerprint, snapshot]);
  if (timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) return fingerprint;
}
