/**
 * Purpose: Validates JSON payloads against JSON Schema rules using the configured schema validator.
 */

import Ajv from "ajv";
import type { JsonSchema } from "../types/assertion.types";
import type { JsonValue } from "../types/request.types";

interface SchemaValidationResult {
  outcome: "valid" | "invalid-body" | "invalid-schema";
  errors: string[];
}

export function validateSchema(body: JsonValue, schema: JsonSchema): SchemaValidationResult {
  if (typeof schema !== "boolean" && (typeof schema !== "object" || schema === null || Array.isArray(schema))) {
    return { outcome: "invalid-schema", errors: ["A JSON Schema must be an object or a boolean."] };
  }

  try {
    // Each assertion has its own schema. This keeps unrelated schemas with the same $id independent.
    const ajv = new Ajv({ allErrors: true, ownProperties: true, strictTypes: false, strictTuples: false });
    const validate = ajv.compile(schema);
    if ("$async" in validate && validate.$async) {
      return { outcome: "invalid-schema", errors: ["Only synchronous JSON Schemas are supported."] };
    }

    if (validate(body)) {
      return { outcome: "valid", errors: [] };
    }

    const errors = (validate.errors ?? []).map((error) =>
      `${error.instancePath || "response body"} ${error.message ?? "failed validation"}`,
    );
    return { outcome: "invalid-body", errors };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not use the JSON Schema.";
    return { outcome: "invalid-schema", errors: [message] };
  }
}
