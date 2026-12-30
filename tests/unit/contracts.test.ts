/** Purpose: Verifies contract dialects, compatibility, evidence, authorization and CI gate outcomes. */

import { expect, test, vi } from "vitest";
import { parseContract } from "@/lib/imports/contract";
import { validateOperation } from "@/engine/contracts/validation";
import { compareContracts } from "@/engine/contracts/comparison";
import { assess, effectiveOutcome } from "@/services/contract-execution";
import { contractCatalog, contractImport, updateContract } from "@/services/contracts";
import type { WorkspaceAccess, WorkspaceTransaction } from "@/services/workspace-access";
import { contractExit } from "../../packages/cli/src/contract-gates";
import { templateMatch } from "@/engine/contracts/model";
import { generateStudioWorkflow } from "@/features/workspace/ci-workflow";

vi.mock("server-only", () => ({}));

const document = (dialect = "3.0.3", schema: object = { type: "string", nullable: true }) => ({
  openapi: dialect, info: { title: "Users", version: "1" }, paths: { "/users/{id}": { post: {
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } },
      { name: "q", in: "query", required: true, schema: { type: "integer", minimum: 1 } },
      { name: "X-Client", in: "header", required: true, schema: { type: "string" } }],
    requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/Payload" } } } },
    responses: { "200": { description: "OK", headers: { "X-Trace": { required: true, schema: { type: "string" } } },
      content: { "application/json": { schema: { $ref: "#/components/schemas/Payload" } }, "text/plain": { schema: { type: "string" } } } },
      "4XX": { description: "Input error" }, default: { description: "Other" } },
  } } }, components: { schemas: { Payload: { type: "object", required: ["items"], properties: {
    items: { type: "array", items: { type: "object", required: ["name"], properties: { name: schema } } },
  } } } },
});
const parse = (input: unknown) => parseContract(JSON.stringify(input), "json");
const req = { url: "https://example.test/users/1?q=2", method: "POST", headers: { "X-Client": "test", "Content-Type": "application/json" },
  body: { items: [{ name: null }] } };
const res = { kind: "response" as const, statusCode: 200, durationMs: 20, headers: [["Content-Type", "application/json; charset=utf-8"], ["X-Trace", "trace"]] as [string, string][],
  body: { items: [{ name: "A" }] } };
test.each([["3.0.3", { type: "string", nullable: true }], ["3.1.0", { type: ["string", "null"] }]] as const)("checks %s local references and nested fields", (dialect, schema) => {
  const snapshot = parse(document(dialect, schema));
  const check = (request: Parameters<typeof validateOperation>[2] = req, response: Parameters<typeof validateOperation>[3] = res) =>
    validateOperation(snapshot.dialect, snapshot.operations[0], request, response);
  expect(check().status).toBe("Passed");
  expect(check({ ...req, url: "https://example.test/users/x" }).issues.map((item) => item.path)).toEqual(expect.arrayContaining(["request.path.id", "request.query.q"]));
  expect(check({ ...req, headers: {} }).status).toBe("Violation");
  expect(check(req, { ...res, body: { items: [{}] } }).issues[0].path).toBe("response.body/items/0/name");
  expect(check(req, { ...res, headers: [] }).status).toBe("Violation");
  expect(check(req, { ...res, statusCode: 422, body: null, headers: [] }).status).toBe("Passed");
  expect(check(req, { ...res, statusCode: 501, body: "" }).status).toBe("Passed");
  expect(validateOperation(snapshot.dialect, snapshot.operations[0], req, undefined).status).toBe("Insufficient evidence");
  expect(validateOperation(snapshot.dialect, snapshot.operations[0], req, undefined, true).status).toBe("Execution error");
});

test("rejects remote pointers, recursive schemas, unsafe YAML aliases and unsupported OpenAPI versions", () => {
  for (const ref of ["https://example.test/schema", "#/components/schemas/Payload"]) {
    expect(() => parse(document("3.1.0", { $ref: ref }))).toThrow();
  }
  expect(() => parseContract("openapi: 3.0.3\ninfo: &i {title: abc, version: '1'}\npaths: *i", "yaml")).toThrow();
  expect(() => parse(document("2.0"))).toThrow();
  expect(() => parseContract("x".repeat(131073), "json")).toThrow();
});

test("checks the compatibility direction of nested inputs and outputs independently", () => {
  const old = parse(document("3.1.0", { type: "string", enum: ["a", "b"] }));
  const next = parse(document("3.1.0", { type: "string", enum: ["a"] }));
  const changes = compareContracts(old, next);
  expect(changes.find((item) => item.path.startsWith("request") && item.rule === "enum")?.severity).toBe("Breaking");
  expect(changes.find((item) => item.path.startsWith("response") && item.rule === "enum")?.severity).toBe("Compatible");
  expect(compareContracts(next, old).find((item) => item.path.startsWith("response") && item.rule === "enum")?.severity).toBe("Breaking");
  expect(compareContracts(old, old)).toEqual([]);
});

test("ambiguous matches require a link, and enforcement changes only an eligible pass", () => {
  const snapshot = parse(document());
  const entry = { id: "a", contractId: "one", snapshot, enforce: true, gate: true };
  const capture = { position: 0, request: req, response: { ...res, statusCode: 200, headers: [] }, error: false };
  expect(assess([entry, { ...entry, id: "b" }], [capture])[0].status).toBe("Insufficient evidence");
  const checks = assess([{ ...entry, linked: snapshot.operations[0].key }], [capture]);
  expect(effectiveOutcome("PASS", checks)).toBe("FAIL");
  expect(effectiveOutcome("PASS", [{ ...checks[0], enforce: false }])).toBe("PASS");
  expect(effectiveOutcome("PASS", [{ ...checks[0], enforce: false }], "CLI")).toBe("FAIL");
  expect(effectiveOutcome("CANCELLED", checks)).toBe("CANCELLED");
});

test("contract authorization, immutable versions and explicit baseline approval", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const access = { id, role: "EDITOR", userId: id } as WorkspaceAccess;
  const updatedAt = new Date("2026-01-01T00:00:00Z");
  const row = { id, baseline: null, versions: [{ number: 1, label: "v1" }], updatedAt, reviews: [] };
  const update = vi.fn();
  const tx = { project: { findFirst: vi.fn().mockResolvedValue(null) }, apiContract: { findFirst: vi.fn().mockResolvedValue(row), update },
    contractVersion: { findUnique: async () => ({ snapshot: parse(document()) }) } } as unknown as WorkspaceTransaction;
  await expect(contractCatalog(tx, id, id)).rejects.toMatchObject({ status: 404 });
  const data = { contract: id, revision: updatedAt.toISOString(), from: 1, to: 1 };
  await expect(updateContract(tx, access, id, { ...data, action: "delete" })).rejects.toMatchObject({ status: 403 });
  await expect(contractImport(tx, access, id, { ...data, action: "import", label: "v1" }, parse(document()), { source: "test" })).rejects.toThrow("distinct");
  await expect(updateContract(tx, access, id, { ...data, action: "approve", revision: "old" })).rejects.toMatchObject({ status: 409 });
  expect(update).not.toHaveBeenCalled();
  await updateContract(tx, access, id, { ...data, action: "approve" });
  expect(update.mock.calls[0][0].data.baseline).toBe(1);
});

test("CLI gates distinguish breaking, report-only and malformed results", () => {
  expect(contractExit([{ breaking: 1 }], true)).toBe(1);
  expect(contractExit([{ breaking: 1 }], false)).toBe(0);
  expect(contractExit([{ breaking: 0 }], true)).toBe(0);
  expect(contractExit([{ breaking: -1 }], true)).toBe(2);
});

test("YAML composition and formats validate input and response without assuming a credential was sent", () => {
  const snapshot = parseContract(`openapi: 3.1.0
info: {title: Test, version: '1'}
components:
  securitySchemes:
    bearer: {type: http, scheme: bearer}
security: [{bearer: []}]
paths:
  /contacts:
    get:
      responses:
        '200':
          description: Contact
          content:
            application/json:
              schema:
                allOf:
                  - {type: object, required: [email]}
                  - {properties: {email: {type: string, format: email}}}`, "yaml");
  const op = snapshot.operations[0];
  const request = { method: "GET", url: "https://example.test/contacts" };
  const response = { ...res, body: { email: "person@example.test" } };
  expect(validateOperation(snapshot.dialect, op, request, response).status).toBe("Insufficient evidence");
  const sent = { ...request, headers: { Authorization: "Bearer example" } };
  expect(validateOperation(snapshot.dialect, op, sent, response).status).toBe("Passed");
  expect(validateOperation(snapshot.dialect, op, sent, { ...response, body: { email: "bad" } }).status).toBe("Violation");
  expect(validateOperation(snapshot.dialect, op, sent, { ...response, statusCode: 201 }).issues[0].rule).toBe("status");
  expect(validateOperation(snapshot.dialect, op, sent, { ...response, headers: [["Content-Type", "text/html"]] }).issues[0].rule).toBe("content-type");
  expect(validateOperation(snapshot.dialect, op, sent, { ...response, body: { email: "[redacted]" } }).status).toBe("Insufficient evidence");
  expect(templateMatch(op, "GET", "/unrelated/contacts")).toBeUndefined();
});

test("incomplete and expensive schemas never report a clean pass", () => {
  const snapshot = parse(document("3.1.0", { type: "string", pattern: "^(a+)+$" }));
  expect(snapshot.operations[0].unsupported).toContain("Complex regular expressions require manual review.");
  expect(validateOperation(snapshot.dialect, snapshot.operations[0], { ...req, body: { items: [{ name: "a" }] } }, res).status).toBe("Unsupported");
  const unsupported = parse(document("3.1.0", { type: "string", format: "unknown" }));
  expect(unsupported.operations[0].unsupported.length).toBeGreaterThan(0);
});

test("detects removed and added operations, optional and required parameters and documentation changes", () => {
  const old = parse(document());
  const next = structuredClone(old);
  const op = next.operations[0];
  op.description = "Clarified description";
  op.parameters.push({ name: "limit", location: "query", required: false, schema: { type: "integer" } });
  op.parameters.push({ name: "sort", location: "query", required: true, schema: { type: "string" } });
  expect(compareContracts(old, next).map(({ severity }) => severity)).toEqual(["Informational", "Compatible", "Breaking"]);
  expect(compareContracts(old, { ...next, operations: [] })[0].severity).toBe("Breaking");
  expect(compareContracts({ ...old, operations: [] }, next)[0].severity).toBe("Compatible");
});

test("workflow contract gates are opt-in and keep the pinned SHA", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const options = { repository: "user/studio", sha: "a".repeat(40), kind: "suite" as const, project: id, definition: id,
    branches: ["main"], push: true, pull: false, cancelSuperseded: true, allowFailure: false, timeout: 600 };
  expect(generateStudioWorkflow(options)).not.toContain("contracts: true");
  const workflow = generateStudioWorkflow({ ...options, contracts: true, breaking: true });
  expect(workflow).toContain("contracts: true");
  expect(workflow).toContain("breaking: true");
  expect(workflow).toContain("@" + options.sha);
});
