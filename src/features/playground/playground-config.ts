/**
 * Purpose: Shares request limits and defaults between the playground and its route handler.
 */

export const SANDBOX_ORIGIN = "http://127.0.0.1:4000";
export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const MAX_TIMEOUT_MS = 60_000;
export const MAX_REQUEST_REDIRECTS = 5;

export function supportsRequestBody(method: string) {
  return method !== "GET" && method !== "HEAD";
}
