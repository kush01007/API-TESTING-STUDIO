/**
 * Purpose: Validates structured test case and workflow definitions before execution.
 */

import type { JsonSchema } from "../types/assertion.types";
import type { JsonValue } from "../types/request.types";
import { validateSchema } from "./schemaValidator";

const JSON_TYPES = ["string", "number", "boolean", "null", "array", "object"];

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isJsonValue(value: unknown, ancestors = new Set<object>()): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if ((!Array.isArray(value) && !isRecord(value)) || ancestors.has(value)) return false;

  ancestors.add(value);
  const children = Array.isArray(value) ? Array.from(value) : Object.values(value);
  const valid = children.every((child) => isJsonValue(child, ancestors));
  ancestors.delete(value);
  return valid;
}

function isPath(value: unknown): boolean {
  return Array.isArray(value) && Array.from(value).every((segment) =>
    typeof segment === "string" || (typeof segment === "number" && Number.isInteger(segment) && segment >= 0),
  );
}

function isHttpUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;

  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function validateRequest(request: unknown): string[] {
  if (!isRecord(request)) return ["Request must be an object."];

  const { url, method, headers, body, timeoutMs } = request;
  const errors: string[] = [];

  if (!isHttpUrl(url)) {
    errors.push("Request URL must be an absolute HTTP or HTTPS URL.");
  }
  if (typeof method !== "string" || !method.trim()) errors.push("Request method is required.");
  if (headers !== undefined && (!isRecord(headers) || Object.values(headers).some((value) => typeof value !== "string"))) {
    errors.push("Request headers must be an object with string values.");
  }
  if (body !== undefined && !isJsonValue(body)) errors.push("Request body must be a JSON value.");
  if (timeoutMs !== undefined &&
      (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647)) {
    errors.push("Request timeout must be a whole number from 1 to 2147483647 ms.");
  }

  return errors;
}

function validateAssertion(assertion: unknown): string | undefined {
  if (!isRecord(assertion)) return "Must be an assertion object.";
  const { type, path, expected, schema, maxMs } = assertion;

  if ((type === "required-field" || ((type === "body" || type === "type") && path !== undefined)) && !isPath(path)) {
    return "Path must be an array of string keys or nonnegative integer indexes.";
  }

  switch (type) {
    case "status":
      if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 100 || expected > 599) {
        return "Expected status must be a whole number from 100 to 599.";
      }
      break;
    case "body":
      if (!isJsonValue(expected)) return "Expected body value must be JSON.";
      break;
    case "type":
      if (typeof expected !== "string" || !JSON_TYPES.includes(expected)) return "Expected type is not a JSON data type.";
      break;
    case "required-field":
      break;
    case "schema": {
      if (!(typeof schema === "boolean" || (isRecord(schema) && isJsonValue(schema)))) {
        return "Schema must be a JSON object or boolean.";
      }
      // Only schema errors matter here. The actual response body is checked after the request.
      const validation = validateSchema(null, schema as JsonSchema);
      if (validation.outcome === "invalid-schema") return `Invalid JSON Schema. ${validation.errors.join(" ")}`;
      break;
    }
    case "response-time":
      if (typeof maxMs !== "number" || !Number.isFinite(maxMs) || maxMs < 0) {
        return "Response time limit must be a finite, nonnegative number.";
      }
      break;
    default:
      return "Unknown assertion type.";
  }
}

export function validateTestDefinition(test: unknown): string[] {
  if (!isRecord(test)) return ["Test definition must be an object."];

  const errors = validateRequest(test.request);
  if (typeof test.id !== "string" || !test.id.trim()) errors.push("Test ID is required.");
  if (typeof test.name !== "string" || !test.name.trim()) errors.push("Test name is required.");

  if (!Array.isArray(test.assertions) || test.assertions.length === 0) {
    errors.push("At least one assertion is required.");
  } else {
    for (const [index, assertion] of test.assertions.entries()) {
      const error = validateAssertion(assertion);
      if (error) errors.push(`Assertion ${index + 1}. ${error}`);
    }
  }

  return errors;
}
