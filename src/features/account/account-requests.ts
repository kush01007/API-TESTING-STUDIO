/** Purpose: Reuses account request guards, body validation, rate limits and safe failure responses. */

import { workspaceEnabled } from "@/lib/env";
import { jsonResponse, readJson } from "@/lib/http";
import { reserveAuthAttempt } from "@/lib/security/rateLimiter";
import { isStudioRequest } from "@/lib/security/studioRequest";

export const unavailable = () => jsonResponse({ message: "Accounts are unavailable. Check your database connection and migrations." }, 503);
export const signInRequired = () => jsonResponse({ message: "Sign in to continue." }, 401);

export function accountGuard(request: Request) {
  if (!workspaceEnabled()) return jsonResponse({ message: "Enable workspace persistence to use platform accounts." }, 503);
  if (!isStudioRequest(request)) return jsonResponse({ message: "A same-origin request is required." }, 403);
  if (!process.env.DATABASE_URL?.trim()) return unavailable();
}

export async function accountRequest(request: Request, handle: () => Promise<Response>) {
  const rejected = accountGuard(request);
  if (rejected) return rejected;
  try { return await handle(); }
  catch (error) { return error instanceof Response ? error : unavailable(); }
}

export async function accountInput(request: Request) {
  const input = await readJson(request, 8 * 1024);
  if (!input.ok) throw jsonResponse({ message: input.message }, input.status);
  if (!input.value || typeof input.value !== "object" || Array.isArray(input.value)) {
    throw jsonResponse({ message: "Send a JSON object." }, 400);
  }
  return input.value as Record<string, unknown>;
}

export async function limitAccountAction(action: Parameters<typeof reserveAuthAttempt>[0], key: string, handle: () => Promise<Response>) {
  const attempt = reserveAuthAttempt(action, key);
  if (!attempt.allowed) return jsonResponse({ message: "Too many attempts. Try again later." }, 429, { "Retry-After": String(attempt.retryAfter) });
  try { return await handle(); }
  finally { attempt.release(); }
}
