/**
 * Purpose: Evaluates response payloads against configured JSON Schema definitions.
 */

import type { AssertionResult, JsonSchema } from "../types/assertion.types";
import type { JsonValue } from "../types/request.types";
import { validateSchema } from "../validators/schemaValidator";

export function assertSchema(body: JsonValue, schema: JsonSchema): AssertionResult {
  const { outcome, errors } = validateSchema(body, schema);
  const passed = outcome === "valid";
  let message = "The response body matches the JSON Schema.";

  if (outcome === "invalid-schema") {
    message = "The JSON Schema could not be used.";
  } else if (outcome === "invalid-body") {
    message = "The response body does not match the JSON Schema.";
  }

  return { type: "schema", passed, expected: "valid", actual: outcome, message, errors };
}
