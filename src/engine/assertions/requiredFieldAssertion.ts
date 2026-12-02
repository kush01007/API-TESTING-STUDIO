/**
 * Purpose: Verifies that required fields are present in API response payloads.
 */

import type { AssertionResult, BodyPath } from "../types/assertion.types";
import type { JsonValue } from "../types/request.types";
import { describeBodyPath, readBodyField } from "./bodyAssertion";

export function assertRequiredField(body: JsonValue, path: BodyPath): AssertionResult {
  const exists = readBodyField(body, path) !== undefined;
  const location = describeBodyPath(path);
  const message = exists ? `${location} is present.` : `${location} is missing.`;

  return { type: "required-field", passed: exists, expected: true, actual: exists, path, message };
}
