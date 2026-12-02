/**
 * Purpose: Generates negative test cases with malformed strings for format-constrained fields.
 */

import type { JsonValue } from "../types/request.types";
import type { FieldRules, FieldVariation } from "./generator.types";

export function matchesFormat(value: string, pattern: RegExp): boolean {
  // A fresh regex keeps stateful flags from changing the supplied rule or later results.
  return new RegExp(pattern).test(value);
}

export function invalidFormatTest(value: JsonValue, rule: FieldRules["format"]): FieldVariation | undefined {
  if (!rule || typeof value !== "string" || !matchesFormat(value, rule.pattern) ||
      matchesFormat(rule.invalidValue, rule.pattern)) {
    return undefined;
  }

  return { action: "replace", label: "Invalid format", value: rule.invalidValue, expectedStatus: rule.invalidStatus };
}
