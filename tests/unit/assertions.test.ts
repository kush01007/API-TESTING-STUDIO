/**
 * Purpose: Covers nested values, types, fields, schema validation, and duration assertions.
 */

import { expect, test } from "vitest";
import { evaluateAssertions } from "../../src/engine/assertions/assertionEngine";
import type { HttpResponse } from "../../src/engine/types/response.types";

const captured: HttpResponse = { kind: "response", statusCode: 201, durationMs: 12, headers: [], body: { items: [{ count: 2, note: null }] } };

test("evaluates all supported assertions for a nested response", () => {
  const result = evaluateAssertions(captured, [
    { type: "status", expected: 201 },
    { type: "body", path: ["items", 0], expected: { note: null, count: 2 } },
    { type: "type", path: ["items", 0, "note"], expected: "null" },
    { type: "required-field", path: ["items", 0, "note"] },
    { type: "schema", schema: { type: "object", properties: { items: { type: "array" } }, required: ["items"] } },
    { type: "response-time", maxMs: 12 },
  ]);
  expect(result.passed).toBe(true);
  expect(result.results.map((assertion) => assertion.passed)).toEqual(Array(6).fill(true));
});

test("reports missing values, mismatches, invalid schemas and slow responses", () => {
  const result = evaluateAssertions(captured, [
    { type: "body", path: ["items", 0, "absent"], expected: null },
    { type: "type", path: ["items"], expected: "object" },
    { type: "schema", schema: { type: "array" } },
    { type: "schema", schema: { type: "unknown" } },
    { type: "response-time", maxMs: 11 },
  ]);
  expect(result.passed).toBe(false);
  expect(result.results.map((assertion) => assertion.passed)).toEqual(Array(5).fill(false));
  expect(result.results[0].message).toMatch(/missing/);
  expect(result.results[2].actual).toBe("invalid-body");
  expect(result.results[3].actual).toBe("invalid-schema");
});

test("keeps expected and actual values and reports nested schema paths in a mixed evaluation", () => {
  const result = evaluateAssertions(captured, [
    { type: "status", expected: 200 },
    { type: "body", path: ["items", 0, "count"], expected: 5 },
    { type: "required-field", path: ["items", 0, "absent"] },
    { type: "schema", schema: { properties: { items: { items: { properties: { count: { type: "string" } } } } } } },
    { type: "type", path: ["items", 0, "count"], expected: "number" },
  ]);
  expect(result).toMatchObject({ passed: false, results: [
    { passed: false, expected: 200, actual: 201 },
    { passed: false, expected: 5, actual: 2 },
    { passed: false, expected: true, actual: false },
    { passed: false, actual: "invalid-body", errors: ["/items/0/count must be string"] },
    { passed: true, expected: "number", actual: "number" },
  ] });
});
