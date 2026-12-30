/** Purpose: Enforces the same-origin and CSRF policy for cookie-authenticated APIs. */

import { studioOrigin } from "@/lib/env";

// An open tab may outlive its session when another tab signs into a different account.
// This assertion can only deny requests. The cookie remains the authority.
export function matchesAccount(request: Request, userId: string) {
  const expected = request.headers.get("x-studio-account");
  return expected === null || expected === userId;
}

export function isStudioRequest(request: Request) {
  const target = studioOrigin(request);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!target || (origin !== null && origin !== target) || (site !== null && site !== "same-origin" && site !== "none")) {
    return false;
  }
  if (request.method === "GET" || request.method === "HEAD") return true;
  return origin === target && request.headers.get("x-studio-request") === "1";
}
