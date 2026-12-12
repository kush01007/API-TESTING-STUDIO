/** Purpose: Enforces the same-origin and CSRF policy for cookie-authenticated APIs. */

import { studioOrigin } from "@/lib/env";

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
