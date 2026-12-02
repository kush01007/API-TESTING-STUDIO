/**
 * Purpose: Defines field rules and request variations for automatic test generation.
 */

import type { JsonDataType } from "../types/assertion.types";
import type { JsonValue } from "../types/request.types";

export interface BoundaryRule {
  value: number;
  atStatus?: number;
  outsideStatus?: number;
}

export interface FieldRules {
  requiredStatus?: number;
  emptyStatus?: number;
  type?: { expected: JsonDataType; invalidStatus: number };
  format?: { pattern: RegExp; invalidValue: string; invalidStatus: number };
  // Bounds apply to numbers, string lengths, or array lengths based on the valid value.
  bounds?: { min?: BoundaryRule; max?: BoundaryRule; step?: number };
}

export type FieldVariation = { label: string; expectedStatus: number } & (
  | { action: "omit" }
  | { action: "replace"; value: JsonValue }
);
