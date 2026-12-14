/** Optional focused checks for the installed dependencies. Not executed in the source-only review. */
import { describe, expect, it } from "vitest";
import { evaluateAssertions } from "../src/engine/assertions/assertionEngine";
import { importOperations } from "../src/lib/imports/openApiMapping";
import type { HttpResponse } from "../src/engine/types/response.types";

const document = {
  openapi: "3.0.3", info: { title: "Fixture API", version: "1.0.0" },
  servers: [{ url: "http://127.0.0.1:4000" }],
  paths: { "/api/products": { get: { responses: { "200": { description: "OK" } } } } },
};
const response: HttpResponse = {
  kind: "response", statusCode: 200, headers: [["content-type", "application/json"]],
  body: { id: 101 }, bodyFormat: "json", durationMs: 10,
};

describe("Quality Phase 2 — native schema and OpenAPI dependencies", () => {
  it("evaluates all six assertion kinds with the installed Ajv", () => {
    const result = evaluateAssertions(response, [
      { type: "status", expected: 200 },
      { type: "body", path: ["id"], expected: 101 },
      { type: "type", path: ["id"], expected: "number" },
      { type: "required-field", path: ["id"] },
      { type: "response-time", maxMs: 100 },
      { type: "schema", schema: { type: "object", required: ["id"], properties: { id: { type: "integer" } } } },
    ]);
    expect(result.passed).toBe(true);
    expect(result.results).toHaveLength(6);
    expect(evaluateAssertions(response, [{ type: "schema", schema: { type: "object", required: ["missing"] } }]).passed).toBe(false);
  });
  it("maps valid JSON for OpenAPI 3.0 and 3.1", () => {
    for (const openapi of ["3.0.3", "3.1.0"]) {
      const operations = importOperations(JSON.stringify({ ...document, openapi }), "json");
      expect(operations).toHaveLength(1);
      expect(operations[0]).toMatchObject({ method: "GET", path: "/api/products", successStatus: 200 });
    }
  });
  it("maps valid YAML using the actual YAML parser", () => {
    const operations = importOperations(`openapi: 3.0.3
info:
  title: Fixture API
  version: '1.0.0'
paths:
  /api/products:
    get:
      responses:
        '200':
          description: OK
`, "yaml");
    expect(operations[0]).toMatchObject({ method: "GET", path: "/api/products", successStatus: 200 });
  });
  it("keeps ambiguous response status for user review", () => {
    const ambiguous = { ...document, paths: { "/api/products": { get: { responses: { "200": { description: "OK" }, "202": { description: "Accepted" } } } } } };
    expect(importOperations(JSON.stringify(ambiguous), "json")[0].successStatus).toBeUndefined();
  });
  it("rejects oversized, invalid, and externally referenced specifications", () => {
    expect(() => importOperations(" ".repeat(128 * 1024 + 1), "json")).toThrow(/128 KiB/);
    expect(() => importOperations("{bad", "json")).toThrow();
    expect(() => importOperations(JSON.stringify({ ...document, paths: { "/api/products": { $ref: "https://example.test/spec.json" } } }), "json")).toThrow(/internal JSON Pointer/);
  });
});
