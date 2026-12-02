/**
 * Purpose: Converts checked playground field settings into bounded engine-generated test cases.
 */

import { generateTests, type FieldRules } from "@/engine/generator/testGenerator";
import type { TestCase } from "@/engine/types/test.types";
import { invalid, isObject, validatePlaygroundRequest, type Validation } from "./playground-server";
import { JSON_TYPES, jsonType, MAX_BOUNDARY_LENGTH, MAX_PLAYGROUND_TESTS, MAX_TEST_CONFIG_BYTES } from "./playground-test-config";

// Match the sandbox format using the first eligible dot, without backtracking across dots.
const emailPattern = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;

function isHttpStatus(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599;
}

function isBoundary(value: unknown, forLength: boolean): value is number {
  return typeof value === "number" && Number.isFinite(value) &&
    (!forLength || (Number.isInteger(value) && value >= 0 && value <= MAX_BOUNDARY_LENGTH));
}

export function preparePlaygroundTests(config: unknown): Validation<TestCase[]> {
  if (!isObject(config)) return invalid("The test configuration must be a JSON object.");

  const baseRequest = validatePlaygroundRequest(config.request);
  if (!baseRequest.ok) return baseRequest;
  const { successStatus, fields } = config;
  if (!isHttpStatus(successStatus)) return invalid("Expected successful status must be a whole number from 100 to 599.");
  if (!Array.isArray(fields)) return invalid("Field settings must be a JSON array.");
  if (fields.length >= MAX_PLAYGROUND_TESTS) {
    return invalid(`Supply at most ${MAX_PLAYGROUND_TESTS - 1} field rule sets.`);
  }

  const { body } = baseRequest.value;
  const rules = new Map<string, FieldRules>();
  for (const entry of fields as unknown[]) {
    if (!isObject(entry) || typeof entry.field !== "string") return invalid("Each field rule set needs a field name.");

    const { field, invalidStatus, required, nonEmpty, expectedType, email, min, max } = entry;
    const label = `Field ${JSON.stringify(field)}.`;
    if (!isObject(body) || !Object.hasOwn(body, field) || rules.has(field)) {
      return invalid(`${label} Field names must be unique and present in the top-level JSON body.`);
    }
    if (!isHttpStatus(invalidStatus)) return invalid(`${label} Expected invalid status must be a whole number from 100 to 599.`);
    if ([required, nonEmpty, email].some((flag) => flag !== undefined && typeof flag !== "boolean")) {
      return invalid(`${label} Required, non-empty, and email settings must be true or false.`);
    }

    const value = body[field];
    const type = jsonType(value);
    if (expectedType !== undefined && (!JSON_TYPES.some((item) => item === expectedType) || expectedType !== type)) {
      return invalid(`${label} The sample value must match the expected JSON data type.`);
    }
    if (email && (typeof value !== "string" || !emailPattern.test(value))) {
      return invalid(`${label} Email validation needs a valid email in the sample body.`);
    }
    if (nonEmpty && (typeof value === "string" || Array.isArray(value) ? value.length === 0 : !isObject(value) || Object.keys(value).length === 0)) {
      return invalid(`${label} Non-empty validation needs a non-empty string, array, or object in the sample body.`);
    }

    if (min !== undefined || max !== undefined) {
      const measure = typeof value === "number" ? value : typeof value === "string" || Array.isArray(value) ? value.length : null;
      if (measure === null) return invalid(`${label} Boundaries require a number, string, or array.`);
      const forLength = type !== "number";
      if ((min !== undefined && !isBoundary(min, forLength)) || (max !== undefined && !isBoundary(max, forLength))) {
        return invalid(`${label} Use finite numeric bounds or whole lengths from 0 to ${MAX_BOUNDARY_LENGTH}.`);
      }
      if ((typeof min === "number" && measure < min) || (typeof max === "number" && measure > max)) {
        return invalid(`${label} The sample value must be between the configured boundaries.`);
      }
      // A length variant can repeat existing array elements. Limit the expanded value before generation.
      if (Array.isArray(value) && typeof max === "number" && value.some((item) =>
        (JSON.stringify(item).length + 1) * (max + 1) > MAX_TEST_CONFIG_BYTES)) {
        return invalid(`${label} Use smaller array items or a lower maximum length.`);
      }
    }

    rules.set(field, {
      requiredStatus: required ? invalidStatus : undefined,
      emptyStatus: nonEmpty ? invalidStatus : undefined,
      type: expectedType === type ? { expected: type, invalidStatus } : undefined,
      format: email ? { pattern: emailPattern, invalidValue: "invalid-email", invalidStatus } : undefined,
      bounds: {
        min: typeof min === "number" ? { value: min, atStatus: successStatus, outsideStatus: invalidStatus } : undefined,
        max: typeof max === "number" ? { value: max, atStatus: successStatus, outsideStatus: invalidStatus } : undefined,
      },
    });
  }

  let tests: TestCase[];
  try {
    tests = generateTests(baseRequest.value, successStatus, Object.fromEntries(rules));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return invalid("The JSON sample is too deeply nested or too large to generate tests.");
  }
  if (tests.length > MAX_PLAYGROUND_TESTS) return invalid(`Generate at most ${MAX_PLAYGROUND_TESTS} tests by selecting fewer rules.`);
  return { ok: true, value: tests };
}
