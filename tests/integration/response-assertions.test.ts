/** Purpose: Verifies assertion routes use sandbox checks, preserve test scope, and redact outcomes. */

import { expect, test, vi } from "vitest";
import { POST as runAssertions } from "@/app/api/playground/tests/assert/route";
import { POST as generate } from "@/app/api/playground/tests/generate/route";
import { POST as runSuite } from "@/app/api/playground/tests/run/route";
import { POST as runChain } from "@/app/api/playground/workflows/run/route";
import type { AssertionDefinition } from "@/engine/types/assertion.types";
import { assertionDrafts, buildResponseAssertions } from "@/features/playground/workspace-assertions";
import { capturedPaths } from "@/features/workbench/assertion-table";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ currentUser: async () => ({ id: "signed-in-test-user", emailVerified: true }) }));

const request = { method: "GET", url: "http://127.0.0.1:4000/api/products" };
const schema: AssertionDefinition = {
  type: "schema",
  schema: { definitions: { item: { type: "number" } }, properties: { id: { $ref: "#/definitions/item" } }, required: ["id"] },
};

function post(value: unknown) {
  return new Request("http://localhost", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost", "X-Studio-Request": "1" }, body: JSON.stringify(value) });
}

test("round trips visual assertion edits and preserves literal keys and array indexes", () => {
  const body = { "a.b": [{ id: 1 }] };
  const path = capturedPaths(body).at(-1);
  expect(path).toBe('["a.b",0,"id"]');
  const rules: AssertionDefinition[] = [{ type: "body", path: ["a.b", 0, "id"], expected: 1 },
    { type: "type", path: ["a.b"], expected: "array" }, { type: "required-field", path: ["a.b"] },
    { type: "status", expected: 200 }, { type: "response-time", maxMs: 500 }, schema];
  expect(buildResponseAssertions(assertionDrafts(rules))).toEqual(rules);
  expect(() => buildResponseAssertions([{ id: "row", type: "required-field", path: "[]", value: "" }])).toThrow(/nonempty/);
  expect(capturedPaths(Array.from({ length: 500 }, (_, index) => index))).toHaveLength(150);
});

test("runs all six response assertion kinds without mutating the submitted request", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn().mockResolvedValue(Response.json({ id: 101 }));
  vi.stubGlobal("fetch", fetch);
  const assertions: AssertionDefinition[] = [
    { type: "status", expected: 200 }, { type: "body", path: ["id"], expected: 101 },
    { type: "type", path: ["id"], expected: "number" }, { type: "required-field", path: ["id"] },
    schema, { type: "response-time", maxMs: 10_000 },
  ];
  const response = await runAssertions(post({ request, assertions }));
  expect(response.status).toBe(200);
  const { result } = await response.json();
  expect(result.status).toBe("PASS");
  expect(result.assertionResults.map(({ passed }: { passed: boolean }) => passed)).toEqual(Array(6).fill(true));
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ method: "GET", url: request.url }), expect.objectContaining({ redirect: "manual" }));
});

test("reports a valid schema mismatch with its failing path, while invalid schemas stop before execution", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn().mockResolvedValue(Response.json({ id: "101" }));
  vi.stubGlobal("fetch", fetch);

  const response = await runAssertions(post({ request, assertions: [{ type: "schema", schema: { type: "invalid" } }] }));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ message: expect.stringContaining("Invalid JSON Schema") });
  expect(fetch).not.toHaveBeenCalled();

  const mismatch = await runAssertions(post({ request, assertions: [schema] }));
  expect(await mismatch.json()).toMatchObject({
    result: { status: "FAIL", assertionResults: [{ actual: "invalid-body", errors: ["/id must be number"] }] },
  });
});

test("applies opt-in assertions to the original sample and leaves error and boundary cases alone", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn(async (outgoing: Request) => {
    const body: { count?: number } = await outgoing.json();
    if (!body.count || body.count > 5) return Response.json({ message: "Bad input" }, { status: 400 });
    return Response.json(body.count === 5 ? {} : { id: 101 }, { status: 201 });
  });
  vi.stubGlobal("fetch", fetch);
  const config = { request: { ...request, method: "POST", body: { count: 3 } },
    successStatus: 201, fields: [{ field: "count", required: true, max: 5, invalidStatus: 400 }], sampleAssertions: [schema] };
  const result = await generate(post(config));
  const { tests } = await result.json();
  expect(tests.map(({ assertions }: { assertions: unknown[] }) => assertions.length)).toEqual([2, 1, 1, 1]);
  expect(tests[0].assertions[1]).toEqual({ type: "schema" });
  expect(fetch).not.toHaveBeenCalled();
  const suite = await runSuite(post({ config }));
  expect(await suite.json()).toMatchObject({ summary: { total: 4, passed: 4, failed: 0, errors: 0 } });
});

test("redacts expected and captured credentials in assertion and response details", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ token: "response-fixture" })));
  const response = await runAssertions(post({ request: { ...request, auth: { type: "bearer", token: "input-fixture" } },
    assertions: [{ type: "body", path: ["token"], expected: "input-fixture" }] }));
  const output = await response.text();
  expect(output).not.toMatch(/response-fixture|input-fixture/);
  expect(JSON.parse(output)).toMatchObject({ result: { status: "FAIL", assertionResults: [{ expected: "[redacted]", actual: "[redacted]" }] } });
});

test("runs a schema assertion in a chain and skips remaining steps on a schema mismatch", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn().mockResolvedValue(Response.json({ id: "101" }));
  vi.stubGlobal("fetch", fetch);
  const result = await runChain(post({ timeoutMs: 10_000, steps: [
    { id: "one", name: "Check shape", request, assertions: [{ type: "status", expected: 200 }, schema] },
    { id: "two", name: "Only after a pass", request, assertions: [{ type: "status", expected: 200 }] },
  ] }));
  expect(await result.json()).toMatchObject({ status: "FAIL", steps: [
    { status: "FAIL", assertions: [{ passed: true }, { errors: ["/id must be number"] }] },
    { status: "SKIPPED" },
  ] });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("rejects unrestricted requests, remote schema references and production calls before fetch", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const schema of [{ properties: { id: { $ref: "https://example.invalid/schema" } } }, { $async: true }, { pattern: "a+" }]) {
    const response = await runAssertions(post({ request, assertions: [{ type: "schema", schema }] }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: expect.stringContaining("Invalid JSON Schema") });
  }
  expect((await runAssertions(post({ request: { ...request, url: "https://example.invalid" }, assertions: [schema] }))).status).toBe(400);
  expect((await runAssertions(post({ request, assertions: Array(13).fill(schema) }))).status).toBe(400);
  vi.stubEnv("NODE_ENV", "production");
  expect((await runAssertions(post({ request, assertions: [schema] }))).status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});
