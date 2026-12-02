/**
 * Purpose: Generates negative test cases using empty strings, arrays or payloads for input fields.
 */

import type { JsonValue } from "../types/request.types";
import type { FieldVariation } from "./generator.types";

export function isEmptyValue(value: JsonValue): boolean {
  if (typeof value === "string" || Array.isArray(value)) return value.length === 0;
  return value !== null && typeof value === "object" && Object.keys(value).length === 0;
}

export function emptyValueTest(value: JsonValue, expectedStatus: number | undefined): FieldVariation | undefined {
  if (expectedStatus === undefined || isEmptyValue(value)) return undefined;

  const variation = { action: "replace" as const, label: "Empty value", expectedStatus };
  if (typeof value === "string") return { ...variation, value: "" };
  if (Array.isArray(value)) return { ...variation, value: [] };
  if (value !== null && typeof value === "object") return { ...variation, value: {} };
  return undefined;
}
