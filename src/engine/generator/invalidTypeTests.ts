/**
 * Purpose: Generates negative test cases by substituting values with mismatched data types.
 */

import type { JsonValue } from "../types/request.types";
import type { FieldRules, FieldVariation } from "./generator.types";

export function invalidTypeTest(value: JsonValue, rule: FieldRules["type"]): FieldVariation | undefined {
  if (!rule) return undefined;

  const actualType = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (actualType !== rule.expected) return undefined;

  return {
    action: "replace",
    label: "Invalid data type",
    value: rule.expected === "number" ? "not a number" : 42,
    expectedStatus: rule.invalidStatus,
  };
}
