/**
 * Purpose: Defines the JSON configuration and limits for generated playground tests.
 */

import type { AssertionDefinition, JsonDataType } from "@/engine/types/assertion.types";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { AuthTestRules } from "@/engine/generator/testGenerator";

export const MAX_PLAYGROUND_TESTS = 25;
export const MAX_PLAYGROUND_ASSERTIONS = 12;
export const MAX_TEST_CONFIG_BYTES = 32 * 1024;
export const MAX_BOUNDARY_LENGTH = 256;
export const JSON_TYPES = ["string", "number", "boolean", "null", "array", "object"] as const satisfies readonly JsonDataType[];

export interface FieldSettings {
  field: string;
  invalidStatus: number;
  required?: boolean;
  nonEmpty?: boolean;
  expectedType?: JsonDataType;
  email?: boolean;
  min?: number;
  max?: number;
}

export interface PlaygroundTestConfig {
  request: HttpRequest;
  successStatus: number;
  fields: FieldSettings[];
  authRules?: AuthTestRules;
  sampleAssertions?: AssertionDefinition[];
}

export function jsonType(value: JsonValue): JsonDataType {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "string") return "string";
  return "object";
}
