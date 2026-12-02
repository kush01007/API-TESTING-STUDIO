/**
 * Purpose: Validates response body fields and values against expected test assertions.
 */

import { isDeepStrictEqual } from "node:util";
import type { AssertionResult, BodyPath } from "../types/assertion.types";
import type { JsonValue } from "../types/request.types";

export function readBodyField(body: JsonValue, path: BodyPath): JsonValue | undefined {
  let value = body;

  for (const segment of path) {
    if (Array.isArray(value)) {
      if (typeof segment !== "number" || !Number.isInteger(segment) ||
          segment < 0 || segment >= value.length || !Object.hasOwn(value, segment)) {
        return undefined;
      }
      value = value[segment];
    } else {
      if (value === null || typeof value !== "object" || typeof segment !== "string" ||
          !Object.hasOwn(value, segment)) {
        return undefined;
      }
      value = value[segment];
    }
  }

  return value;
}

export function describeBodyPath(path: BodyPath): string {
  return path.length === 0 ? "The response body" : `The response body field at ${JSON.stringify(path)}`;
}

export function assertBody(body: JsonValue, expected: JsonValue, path: BodyPath = []): AssertionResult {
  const actual = readBodyField(body, path);
  const location = describeBodyPath(path);
  const passed = isDeepStrictEqual(expected, actual);
  let message = `${location} differs from the expected value.`;

  if (actual === undefined) {
    message = `${location} is missing.`;
  } else if (passed) {
    message = `${location} matches the expected value.`;
  }

  return { type: "body", passed, expected, actual, path, message };
}
