/** Purpose: Checks OpenAPI mapping and sandbox execution policies without starting local servers. */

import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { parse } from "yaml";
import { POST as send } from "@/app/api/playground/request/route";
import { POST as runChain } from "@/app/api/playground/workflows/run/route";
import { POST as runSuiteRoute } from "@/app/api/playground/tests/run/route";
import { POST as generate } from "@/app/api/playground/tests/generate/route";
import { MAX_WORKFLOW_STEPS } from "@/engine/types/workflow.types";
import { preparePlaygroundTests } from "@/features/playground/playground-test-server";
import { importOperations } from "@/lib/imports/openApiMapping";

const currentUser = vi.hoisted(() => vi.fn(async (): Promise<{ id: string; emailVerified: boolean } | null> =>
  ({ id: "signed-in-test-user", emailVerified: true })));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ currentUser }));

const sandboxOrigin = "http://127.0.0.1:4000";
const registrationSpec = readFileSync(new URL("../../sandbox/registration.openapi.yaml", import.meta.url), "utf8");

function post(value: unknown) {
  return new Request("http://localhost", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost", "X-Studio-Request": "1" }, body: JSON.stringify(value),
  });
}

test("imports the registration contract from OpenAPI 3.1 YAML or 3.0 JSON and generates seven tests", () => {
  const [operation] = importOperations(registrationSpec, "yaml");
  const json = parse(registrationSpec);
  json.openapi = "3.0.3";
  expect(importOperations(JSON.stringify(json), "json")).toEqual([operation]);
  expect(operation).toMatchObject({ method: "POST", path: "/api/register", successStatus: 201, invalidStatus: 400 });
  expect(operation.fields).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "email", email: true, required: true }),
    expect.objectContaining({ field: "password", nonEmpty: true, required: true }),
  ]));
  vi.stubEnv("NODE_ENV", "development");
  const prepared = preparePlaygroundTests({
    request: { url: `${sandboxOrigin}${operation.path}`, method: operation.method, body: operation.body },
    successStatus: operation.successStatus,
    fields: operation.fields.map((field) => ({ ...field, invalidStatus: operation.invalidStatus })),
  });
  expect(prepared).toMatchObject({ ok: true });
  if (prepared.ok) {
    expect(prepared.value).toHaveLength(7);
    expect(prepared.value.map(({ assertions }) => assertions[0])).toEqual([
      { type: "status", expected: 201 }, ...Array(6).fill({ type: "status", expected: 400 }),
    ]);
  }
});

test("rejects external references and leaves ambiguous statuses for review", () => {
  const external = registrationSpec.replace("#/components/schemas/Registration", "./registration-schema.yaml");
  expect(() => importOperations(external, "yaml")).toThrow(/reference/i);
  const json = parse(registrationSpec);
  json.paths["/api/register"].post.responses["202"] = { description: "Accepted" };
  expect(importOperations(JSON.stringify(json), "json")[0].successStatus).toBeUndefined();
});

test.each([
  ["malformed JSON", "{", "json", /Invalid JSON/],
  ["invalid OpenAPI section", '{"openapi":"3.1.0","info":{}}', "json", /Invalid OpenAPI/],
  ["unsupported internal anchor", registrationSpec.replace("#/components/schemas/Registration", "#alias"), "yaml", /internal JSON Pointer/],
  ["unresolved reference", registrationSpec.replace("#/components/schemas/Registration", "#/components/schemas/Unknown"), "yaml", /missing value/],
] as const)("rejects %s during OpenAPI import", (_label, source, format, error) => {
  expect(() => importOperations(source, format)).toThrow(error);
});

test("gates manual requests by environment and origin and redacts returned credentials", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ echo: "fictional-test-token" }, { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  const request = { url: `${sandboxOrigin}/api/test`, method: "GET", auth: { type: "bearer", token: "fictional-test-token" } };
  vi.stubEnv("NODE_ENV", "production");
  expect((await send(post(request))).status).toBe(404);
  vi.stubEnv("NODE_ENV", "development");
  expect((await send(post({ ...request, url: "https://example.invalid" }))).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();

  const response = await send(post(request));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ statusCode: 403, body: { echo: "[redacted]" } });
  expect(fetch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ redirect: "manual" }));
});

test("requires a valid platform session before accepting sandbox or workflow work", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const handler of [send, runChain, runSuiteRoute, generate]) {
    currentUser.mockResolvedValueOnce(null);
    expect((await handler(post({}))).status).toBe(401);
  }
  expect(fetch).not.toHaveBeenCalled();
});

test("rejects a substituted off-origin workflow URL and redacts extracted secrets", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn().mockResolvedValue(Response.json({ token: "temporary-fixture", next: "https://example.invalid" }));
  vi.stubGlobal("fetch", fetch);
  const response = await runChain(post({ timeoutMs: 5000, steps: [
    { id: "first", name: "Obtain values", request: { url: `${sandboxOrigin}/api/test`, method: "GET" },
      assertions: [{ type: "status", expected: 200 }],
      extract: [{ name: "next", path: "body.next" }, { name: "token", path: "body.token", sensitive: true }] },
    { id: "second", name: "Follow value", request: { url: "{{next}}", method: "GET" }, assertions: [{ type: "status", expected: 200 }] },
  ] }));
  expect(response.status).toBe(200);
  const output = await response.text();
  expect(output).not.toContain("temporary-fixture");
  expect(JSON.parse(output)).toMatchObject({ status: "ERROR", steps: [{ status: "PASS" }, { status: "ERROR" }] });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("rejects invalid URLs and development route size limits before an outbound request", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("NODE_ENV", "development");
  for (const url of ["relative", "file:///draft-fixture.json", "https://example.invalid", "http://127.0.0.1:4001/api/test"]) {
    expect((await send(post({ url, method: "GET" }))).status).toBe(400);
  }
  const request = { url: `${sandboxOrigin}/api/test`, method: "POST", body: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`f${i}`, "fixture"])) };
  const config = { request, successStatus: 201, fields: Object.keys(request.body).map((field) => ({ field, invalidStatus: 400, required: true, nonEmpty: true })) };
  expect((await generate(post(config))).status).toBe(400);
  expect((await runSuiteRoute(post({ config }))).status).toBe(400);
  const steps = Array.from({ length: MAX_WORKFLOW_STEPS + 1 }, (_, i) => ({
    id: `s${i}`, name: `Step ${i}`, request, assertions: [{ type: "status", expected: 200 }],
  }));
  expect((await runChain(post({ steps, timeoutMs: 5000 }))).status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});

test("captures a redirect from the sandbox without following its target", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn().mockResolvedValue(Response.redirect("https://example.invalid"));
  vi.stubGlobal("fetch", fetch);
  const response = await send(post({ url: `${sandboxOrigin}/api/test`, method: "GET" }));
  expect(await response.json()).toMatchObject({ kind: "response", statusCode: 302 });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.any(Request), expect.objectContaining({ redirect: "manual" }));
});
