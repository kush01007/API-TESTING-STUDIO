/**
 * Purpose: Verifies regression classifications, ignored paths, timing thresholds, and safety bounds.
 */

import { expect, test } from "vitest";
import { detectRegression } from "../../src/engine/regression/regressionDetector";
import { compareResponses, validateRegressionSnapshot } from "../../src/engine/regression/resultComparator";
import type { JsonValue } from "../../src/engine/types/request.types";
import type { HttpResponse } from "../../src/engine/types/response.types";

function response(body: JsonValue, statusCode = 200, durationMs = 20, bodyFormat: HttpResponse["bodyFormat"] = "json"): HttpResponse {
  return { kind: "response", body, statusCode, durationMs, bodyFormat, headers: [] };
}

test("classifies the sandbox fixture as two breaking and one non-breaking change", () => {
  const before = response({ id: 101, name: "Perfume", price: 599, stock: 20 });
  const after = response({ category: "Fragrance", price: "599", name: "Perfume", id: 101 });
  const result = detectRegression(before, after);
  expect(result).toMatchObject({ status: "REGRESSION", counts: { breaking: 2, nonBreaking: 1, informational: 0 } });
  expect(result.differences).toMatchObject([
    { path: "/category", category: "field-added" },
    { path: "/price", category: "type-changed", previous: 599, current: "599" },
    { path: "/stock", category: "field-removed", previous: 20 },
  ]);
});

test("ignores dynamic nested fields and JSON object key order", () => {
  const before = response({ token: "old", items: [{ id: 1, active: true }] });
  const after = response({ items: [{ active: true, id: 2 }], token: "new" });
  expect(detectRegression(before, after, { ignoredPaths: ["/token", "items.*.id"] }).status).toBe("UNCHANGED");
  expect(detectRegression(before, after, { compareValues: false }).status).toBe("UNCHANGED");
  expect(detectRegression(before, after).counts.informational).toBe(2);
});

test("detects nested shape, array length, status and response-time changes", () => {
  const before = response({ items: [{ price: 10 }, { price: 20 }] }, 200, 100);
  const after = response({ items: [{ price: { amount: 10 } }] }, 503, 160);
  const categories = compareResponses(before, after, { toleranceMs: 30, tolerancePercent: 50 }).map((diff) => diff.category);
  expect(categories).toEqual(["status-changed", "type-changed", "array-length-changed", "response-time-degraded"]);
  expect(compareResponses(before, response(before.body, 200, 150), { toleranceMs: 10, tolerancePercent: 50 })).toEqual([]);
});

test("compares empty and text responses and rejects oversized or deep snapshots", () => {
  expect(compareResponses(response("", 204, 20, "text"), response("", 204, 20, "text"))).toEqual([]);
  expect(compareResponses(response({}), response("{broken", 200, 20, "text"))[0].category).toBe("format-changed");
  expect(() => validateRegressionSnapshot(response("x".repeat(64 * 1024)))).toThrow(/64 KiB/);
  let nested: JsonValue = null;
  for (let i = 0; i < 34; i++) nested = { nested };
  expect(() => validateRegressionSnapshot(response(nested))).toThrow(/deeply nested/);
});
