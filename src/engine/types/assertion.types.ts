/**
 * Purpose: Defines engine-level TypeScript types for assertion definitions and evaluation outcomes.
 */

import type { JsonValue } from "./request.types";

export interface StatusAssertionResult {
  passed: boolean;
  expected: number;
  actual: number;
  message: string;
}

// Strings select object fields and numbers select array elements. [] selects the root.
export type BodyPath = readonly (string | number)[];
export type JsonDataType = "string" | "number" | "boolean" | "null" | "array" | "object";
export type JsonSchema = boolean | { [keyword: string]: JsonValue };

export type AssertionDefinition =
  | { type: "status"; expected: number }
  | { type: "body"; path?: BodyPath; expected: JsonValue }
  | { type: "type"; path?: BodyPath; expected: JsonDataType }
  | { type: "required-field"; path: BodyPath }
  | { type: "schema"; schema: JsonSchema }
  | { type: "response-time"; maxMs: number };

export interface AssertionResult {
  type: AssertionDefinition["type"];
  passed: boolean;
  expected: JsonValue;
  actual: JsonValue | undefined;
  message: string;
  path?: BodyPath;
  errors?: string[];
}

export interface AssertionEvaluation {
  passed: boolean;
  results: AssertionResult[];
}
