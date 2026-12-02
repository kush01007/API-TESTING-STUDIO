/**
 * Purpose: Generates negative test cases by omitting required fields from request payloads.
 */

import type { FieldVariation } from "./generator.types";

export function missingFieldTest(expectedStatus: number | undefined): FieldVariation | undefined {
  if (expectedStatus === undefined) return undefined;
  return { action: "omit", label: "Missing required field", expectedStatus };
}
