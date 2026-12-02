/**
 * Purpose: Checks whether API request durations remain within configured response time limits.
 */

import type { AssertionResult } from "../types/assertion.types";

export function assertResponseTime(durationMs: number, maxMs: number): AssertionResult {
  const result = { type: "response-time" as const, expected: maxMs, actual: durationMs };

  if (!Number.isFinite(maxMs) || maxMs < 0) {
    return { ...result, passed: false, message: "The response time limit must be a finite, nonnegative number." };
  }
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return { ...result, passed: false, message: "The captured response duration is invalid." };
  }

  const passed = durationMs <= maxMs;
  const message = passed
    ? `Response time ${durationMs} ms is within the ${maxMs} ms limit.`
    : `Response time ${durationMs} ms exceeds the ${maxMs} ms limit.`;

  return { ...result, passed, message };
}
