/** Purpose: Verifies deterministic request variations and explicit credential scenarios. */

import { expect, test } from "vitest";
import { generateTests } from "@/engine/generator/testGenerator";
import type { HttpRequest } from "@/engine/types/request.types";
import type { FieldRules } from "@/engine/generator/testGenerator";

const url = "http://127.0.0.1:4000/test";

test("generates configured boundary cases without mutating the sample request", () => {
  const request: HttpRequest = { url, method: "POST", body: { amount: 5, tags: ["one", "two"] } };
  const tests = generateTests(request, 201, {
    amount: { bounds: { min: { value: 1, atStatus: 201, outsideStatus: 422 }, max: { value: 9, outsideStatus: 422 } } },
    tags: { requiredStatus: 400 },
    undocumented: { requiredStatus: 400 },
  });
  expect(tests.map(({ request, assertions }) => [request.body, assertions[0]])).toEqual([
    [{ amount: 5, tags: ["one", "two"] }, { type: "status", expected: 201 }],
    [{ amount: 1, tags: ["one", "two"] }, { type: "status", expected: 201 }],
    [{ amount: 0, tags: ["one", "two"] }, { type: "status", expected: 422 }],
    [{ amount: 10, tags: ["one", "two"] }, { type: "status", expected: 422 }],
    [{ amount: 5 }, { type: "status", expected: 400 }],
  ]);
  expect(request.body).toEqual({ amount: 5, tags: ["one", "two"] });
});

test("includes only supplied credential scenarios and removes inherited credentials in the missing case", () => {
  const credentials = { type: "api-key", location: "query", name: "app-key", value: "valid-fixture" } as const;
  const request: HttpRequest = {
    url: `${url}?app-key=old&color=red`, method: "GET", headers: { "X-Other": "keep" },
    auth: credentials,
  };
  const tests = generateTests(request, 200, {}, {
    missingStatus: 401,
    invalid: { credentials: { ...credentials, value: "invalid-fixture" }, expectedStatus: 404 },
    insufficient: { credentials: { ...credentials, value: "viewer-fixture" }, expectedStatus: 403 },
  });
  expect(tests.map(({ name, assertions }) => [name, assertions[0]])).toEqual([
    ["Valid credentials", { type: "status", expected: 200 }],
    ["Missing credentials", { type: "status", expected: 401 }],
    ["Invalid credentials", { type: "status", expected: 404 }],
    ["Insufficient permissions", { type: "status", expected: 403 }],
  ]);
  expect(tests[1].request.auth).toBeUndefined();
  expect(tests[1].request.url).toBe(`${url}?color=red`);
  expect(tests[1].request.headers).toEqual(request.headers);
  expect(request.url).toBe(`${url}?app-key=old&color=red`);
});

test("generates deterministic single-field mutations for required, empty, type and format rules", () => {
  const request: HttpRequest = { method: "POST", url, headers: { accept: "application/json" },
    body: { email: "tester@example.test", password: "fixture" } };
  const rules: Record<string, FieldRules> = {
    email: { requiredStatus: 400, type: { expected: "string", invalidStatus: 422 },
      format: { pattern: /@/, invalidValue: "invalid", invalidStatus: 400 } },
    password: { emptyStatus: 400 },
  };
  const generated = generateTests(request, 201, rules);
  expect(generateTests(request, 201, rules)).toEqual(generated);
  expect(generated.map((item) => item.assertions[0])).toEqual([201, 400, 422, 400, 400].map((expected) => ({ type: "status", expected })));
  expect(generated.map((item) => item.request.body)).toMatchObject([
    { email: "tester@example.test", password: "fixture" }, { password: "fixture" },
    { email: 42, password: "fixture" },
    { email: "invalid", password: "fixture" }, { email: "tester@example.test", password: "" },
  ]);
  expect(generated[1].request.body).not.toHaveProperty("email");
  expect(generated[0].request).toEqual(request);
  expect(generated[0].request.body).not.toBe(request.body);
});
