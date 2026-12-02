/**
 * Purpose: Checks whether response field values match their expected data types.
 */

import type { AssertionResult, BodyPath, JsonDataType } from "../types/assertion.types";
import type { JsonValue } from "../types/request.types";
import { describeBodyPath, readBodyField } from "./bodyAssertion";

function getDataType(value: JsonValue | undefined): JsonDataType | "missing" {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "object";
}

export function assertType(body: JsonValue, expected: JsonDataType, path: BodyPath = []): AssertionResult {
  const actual = getDataType(readBodyField(body, path));
  const passed = expected === actual;
  const location = describeBodyPath(path);
  let message = `${location} has type ${actual}, but expected ${expected}.`;

  if (actual === "missing") {
    message = `${location} is missing. Expected type ${expected}.`;
  } else if (passed) {
    message = `${location} has the expected type ${expected}.`;
  }

  return { type: "type", passed, expected, actual, path, message };
}
