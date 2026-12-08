/** Purpose: Verifies test definitions are checked before any request is executed. */

import { expect, test, vi } from "vitest";
import { runTest } from "@/engine/runner/testRunner";
import { validateTestDefinition } from "@/engine/validators/testDefinitionValidator";
import type { TestCase } from "@/engine/types/test.types";

const definition: TestCase = {
  id: "check", name: "Fixture",
  request: { method: "GET", url: "http://127.0.0.1:4000/api/products" },
  assertions: [{ type: "status", expected: 200 }]
};

test("accepts a valid definition and reports all malformed request fields together", () => {
  expect(validateTestDefinition(definition)).toEqual([]);
  expect(validateTestDefinition({
    ...definition, request: { method: "", url: "relative/path", timeoutMs: 0, headers: { accept: 123 }, body: Infinity },
  })).toEqual([
    expect.stringMatching(/URL/), expect.stringMatching(/method/), expect.stringMatching(/headers/),
    expect.stringMatching(/body/), expect.stringMatching(/timeout/),
  ]);
});

test("reports unsupported assertions and invalid nested paths with numbered messages", () => {
  expect(validateTestDefinition({ ...definition, assertions: [{ type: "unexpected" }, { type: "body", path: ["items", -1], expected: true }] }))
    .toEqual(["Assertion 1. Unknown assertion type.", expect.stringMatching(/^Assertion 2. Path/)]);
});

test("classifies an empty assertion list as an invalid test without contacting the API", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(await runTest({ ...definition, assertions: [] })).toMatchObject({
    status: "ERROR", response: null, assertionResults: [], error: { kind: "invalid-test" },
  });
  expect(fetch).not.toHaveBeenCalled();
});
