/**
 * Purpose: Compares actual HTTP status codes with expected status codes.
 */

import type { StatusAssertionResult } from "../types/assertion.types";

export function assertStatus(expected: number, actual: number): StatusAssertionResult {
  const passed = expected === actual;
  const message = passed
    ? `Received the expected HTTP status ${expected}.`
    : `Expected HTTP status ${expected}, but received ${actual}.`;

  return { passed, expected, actual, message };
}
