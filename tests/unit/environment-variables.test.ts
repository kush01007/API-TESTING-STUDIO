/** Purpose: Verifies reusable request templates, typed substitution and authenticated secret storage. */

import { afterEach, expect, test, vi } from "vitest";
import { encodeQueryValue, resolveRequest, resolveUrl } from "@/engine/chaining/variableResolver";
import { runWorkflow } from "@/engine/chaining/workflowRunner";
import type { JsonValue } from "@/engine/types/request.types";
import { validateEnvironmentVariables } from "@/features/workspace/environment-data";
import { savedDraft } from "@/features/workspace/workspace-data";
import { decryptEnvironmentSecret, encryptEnvironmentSecret } from "@/lib/security/environment-secrets";

vi.mock("server-only", () => ({}));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test("resolves URL, query, header, body and Auth values without changing the template", () => {
  const bindings = new Map<string, JsonValue>([["baseUrl", "http://127.0.0.1:4000"], ["id", 101], ["text", 'A&B "quoted"'], ["empty", ""], ["object", { active: true }]]);
  const template = { method: "POST", url: "{{baseUrl}}/api/{{id}}?text=" + encodeQueryValue("x {{text}} {{id}}"),
    headers: { "x-example": "{{text}}/{{id}}" }, body: { id: "{{id}}", text: "{{text}}", empty: "{{empty}}", object: "{{object}}" },
    auth: { type: "bearer", token: "{{text}}" } as const };
  const result = resolveRequest(template, bindings);
  expect(result.url).toBe("http://127.0.0.1:4000/api/101?text=x%20A%26B%20%22quoted%22%20101");
  expect(result.headers?.["x-example"]).toBe('A&B "quoted"/101');
  expect(result.body).toEqual({ id: 101, text: 'A&B "quoted"', empty: "", object: { active: true } });
  expect(JSON.stringify(result.body)).toContain('\\"quoted\\"');
  expect(result.auth).toEqual({ type: "bearer", token: 'A&B "quoted"' });
  expect(template.body.id).toBe("{{id}}");
  expect(result.body && typeof result.body === "object" && !Array.isArray(result.body) && result.body.object).not.toBe(bindings.get("object"));
});

test("distinguishes disabled, missing and empty variables and treats substitutions as one pass", () => {
  const request = { method: "GET", url: "http://127.0.0.1:4000/{{id}}" };
  expect(() => resolveRequest(request, new Map())).toThrow(/missing/);
  expect(() => resolveRequest(request, new Map([["id", ""]]), { disabled: new Set(["id"]) })).toThrow(/disabled/);
  expect(resolveRequest(request, new Map([["id", ""]])).url).toBe("http://127.0.0.1:4000/");
  const output = resolveRequest({ ...request, url: "http://127.0.0.1:4000", headers: { example: "{{one}}" } }, new Map([["one", "{{two}}"], ["two", "replacement"]]));
  expect(output.headers?.example).toBe("{{two}}");
  expect(() => resolveRequest({ ...request, url: "http://127.0.0.1:4000/{{foo-bar}}" }, new Map())).toThrow(/substitutions/);
});

test("blocks secret references and secret aliases in URLs and query authentication", () => {
  const values = new Map([["token", "fake-environment-token"], ["echo", "fake-environment-token"]]);
  const options = { values, secrets: new Set(["token"]), privateValues: new Set(["fake-environment-token"]) };
  expect(() => resolveUrl("https://example.test?q={{token}}", options)).toThrow(/cannot be used/);
  expect(() => resolveUrl("https://example.test/{{echo}}", options)).toThrow(/contains a secret/);
  expect(() => resolveRequest({ method: "GET", url: "https://example.test", auth: { type: "api-key", location: "query", name: "test", value: "{{token}}" } }, values, options)).toThrow(/cannot be used/);
});

test("runtime extraction shadows environment variables only for the running workflow", async () => {
  const base = "http://127.0.0.1:4000";
  const fetch = vi.fn().mockImplementation(async () => Response.json({ id: 27 }));
  vi.stubGlobal("fetch", fetch);
  const assertion = [{ type: "status", expected: 200 }] as const;
  const first = { id: "first", name: "First", request: { method: "GET", url: "{{baseUrl}}/{{id}}" }, assertions: assertion,
    extract: [{ name: "id", path: "body.id" }] };
  const next = { id: "next", name: "Next", request: { method: "POST", url: "{{baseUrl}}/{{id}}", body: { value: "{{id}}" } }, assertions: assertion };
  const bindings = { values: new Map<string, JsonValue>([["baseUrl", base], ["id", "seed"]]) };
  const result = await runWorkflow({ steps: [first, next], timeoutMs: 1000 }, undefined, bindings);
  expect(result.status).toBe("PASS");
  expect(result.steps.map((step) => step.request?.url)).toEqual([`${base}/seed`, `${base}/27`]);
  expect(result.steps[1].request?.body).toEqual({ value: 27 });
  const another = await runWorkflow({ steps: [next], timeoutMs: 1000 }, undefined, bindings);
  expect(another.steps[0].request?.body).toEqual({ value: "seed" });
  expect(bindings.values.get("id")).toBe("seed");
});

test("keeps URL and credential references in saved drafts while stripping literal secrets", () => {
  const draft = { method: "POST", url: "{{baseUrl}}/api/{{id}}/..?literal=1&api_key=raw-secret-value", config: {
    headers: [{ key: "Authorization", value: "Bearer {{token}}" }], queries: [{ key: "page", value: "{{page}}" }],
    auth: { type: "bearer", value: "{{token}}" }, body: { password: "{{pass}}" },
  } };
  const saved = savedDraft(draft);
  expect(saved.url).toBe("{{baseUrl}}/api/{{id}}/..?literal=1&api_key=");
  expect(saved.config).toMatchObject({ auth: { type: "bearer", value: "{{token}}" }, body: { password: "{{pass}}" }, headers: draft.config.headers });
  expect(savedDraft(saved)).toEqual(saved);
  expect(JSON.stringify(saved)).not.toContain("raw-secret-value");
});

test("checks safe names, duplicate names, supported variable values and limits", () => {
  const text = { name: "apiVersion", type: "text", enabled: true, value: "" };
  expect(validateEnvironmentVariables([text])[0].value).toBe("");
  expect(() => validateEnvironmentVariables([text, text])).toThrow(/more than once/);
  expect(() => validateEnvironmentVariables([{ ...text, name: "constructor" }])).toThrow(/variable name/);
  expect(() => validateEnvironmentVariables([{ ...text, value: "{{self}}" }])).toThrow(/references/);
  expect(() => validateEnvironmentVariables([{ ...text, type: "secret", value: "" }])).toThrow(/non-empty/);
  expect(() => validateEnvironmentVariables([{ ...text, value: "x".repeat(2049) }])).toThrow(/2048/);
});

test("encrypts with a fresh nonce and rejects tampering, wrong rows and invalid key configuration", () => {
  vi.stubEnv("STUDIO_ENVIRONMENT_KEY", "incorrect-key-fixture");
  expect(() => encryptEnvironmentSecret("sample", "env", "row")).toThrow(/STUDIO_ENVIRONMENT_KEY/);
  vi.stubEnv("STUDIO_ENVIRONMENT_KEY", Buffer.alloc(32, 4).toString("base64"));
  const fake = "secret-fixture-with-quote\"";
  const first = encryptEnvironmentSecret(fake, "env", "row");
  const second = encryptEnvironmentSecret(fake, "env", "row");
  expect(first.iv).not.toBe(second.iv);
  expect(JSON.stringify(first)).not.toContain(fake);
  expect(decryptEnvironmentSecret(first, "env", "row")).toBe(fake);
  expect(() => decryptEnvironmentSecret(first, "another", "row")).toThrow(/could not be decrypted/);
  expect(() => decryptEnvironmentSecret({ ...first, data: "AAAA" }, "env", "row")).toThrow(/could not be decrypted/);
});
