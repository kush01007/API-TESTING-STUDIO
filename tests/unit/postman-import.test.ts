/** Purpose: Covers Postman draft conversion, redaction, hierarchy and import integrity. */

import { expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { parsePostman, postmanLeaves, postmanPreview, MAX_POSTMAN_BYTES, type PostmanNode } from "../../src/lib/imports/postman-source";
import { importPostman, nextImportName, selectedPostmanItems, selectedPostmanTree } from "../../src/services/postman-import";
import { mergeEnvironmentVariables } from "../../src/services/environment.service";
import type { WorkspaceAccess, WorkspaceTransaction } from "../../src/services/workspace-access";
import type { VariableInput } from "../../src/features/workspace/environment-data";

vi.mock("server-only", () => ({}));

const url = "http://127.0.0.1:4000/api/items";
const asCollection = (item: unknown[], extra: Record<string, unknown> = {}, version = "2.1.0") =>
  JSON.stringify({ info: { name: "Fixture", schema: "https://schema.getpostman.com/json/collection/v" + version + "/collection.json" }, item, ...extra });
const asEnvironment = (values: unknown[]) => JSON.stringify({ name: "Fixture environment", _postman_variable_scope: "environment", values });
const synth = "synthetic-secret-fixture-only";
const ref = "{{apiToken}}";

function fixtureRequest(name: string, request: Record<string, unknown> = {}) {
  return { name, request: { method: "POST", url, ...request } };
}

function request(node: PostmanNode) {
  if (node.kind !== "request") throw new Error("Expected request fixture");
  return node;
}

test.each(["2.0.0", "2.1.0"])("maps %s nested auth, URL components, queries and disabled fields", (version) => {
  const token = version === "2.0.0" ? { token: ref } : [{ key: "token", value: ref, type: "string" }];
  const source = asCollection([
    { name: "One", item: [
      fixtureRequest("first", { url: { raw: url + "/:id?q=one&q=", variable: [{ key: "id", value: "{{itemId}}" }],
        query: [{ key: "q", value: "one" }, { key: "q", value: "" }, { key: "q", value: "disabled", disabled: true }] },
        header: [{ key: "x-many", value: "one" }, { key: "x-many", value: "two", disabled: true }] }),
      { name: "Two", auth: { type: "basic", basic: { username: "{{username}}", password: "{{password}}" } },
        item: [fixtureRequest("inherited folder"), fixtureRequest("none", { auth: { type: "noauth" } })] },
      { name: "Empty", item: [] },
    ] },
    { name: "String URL", request: url },
  ], { auth: { type: "bearer", bearer: token } }, version);
  const document = parsePostman(source);
  if (document.kind !== "collection") throw new Error("Expected collection fixture");
  expect(postmanLeaves(document.nodes)).toEqual(["0.0", "0.1.0", "0.1.1", "0.2", "1"]);
  const [folder, stringUrl] = document.nodes;
  expect(request(stringUrl).draft).toMatchObject({ method: "GET", url });
  if (folder.kind !== "folder") throw new Error("Expected folder fixture");
  const first = request(folder.children[0]);
  expect(first.draft).toMatchObject({
    url: url + "/:id", config: { auth: { type: "bearer", value: ref },
      headers: [{ key: "x-many", value: "one" }, { key: "x-many", value: "two", enabled: false }],
      queries: [{ key: "q", value: "one" }, { key: "q", value: "" }, { key: "q", value: "disabled", enabled: false }],
      advanced: { path: [{ key: "id", value: "{{itemId}}" }] } },
  });
  const nested = folder.children[1];
  if (nested.kind !== "folder") throw new Error("Expected nested folder fixture");
  expect(request(nested.children[0]).draft?.config.auth).toEqual({ type: "basic", username: "{{username}}", value: "{{password}}" });
  expect(request(nested.children[1]).draft?.config.auth).toEqual({ type: "none" });
  const tree = selectedPostmanTree(document.nodes, selectedPostmanItems(["0.1.1", "0.2"], postmanLeaves(document.nodes)));
  expect(tree).toMatchObject([{ name: "One", children: [{ name: "Two", children: [{ name: "none" }] }, { name: "Empty", children: [] }] }]);
  expect(() => selectedPostmanItems(["0.0", "0.0"], postmanLeaves(document.nodes))).toThrow("duplicate");
  expect(() => selectedPostmanItems(["0"], postmanLeaves(document.nodes))).toThrow("unavailable");
});

test("keeps body drafts and file slots while reporting unavailable wire behavior", () => {
  const modes = [
    undefined,
    { mode: "raw", raw: '{"incomplete":', options: { raw: { language: "json" } } },
    { mode: "raw", raw: "plain" },
    { mode: "raw", raw: "<a/>", options: { raw: { language: "xml" } } },
    { mode: "raw", raw: "<p>test</p>", options: { raw: { language: "html" } } },
    { mode: "urlencoded", urlencoded: [{ key: "field", value: "" }, { key: "field", value: "extra", disabled: true }] },
    { mode: "formdata", formdata: [{ key: "field", value: "v" }, { type: "file", key: "upload", src: "C:/fixture/local-file.txt" }] },
    { mode: "file", file: { src: "C:/fixture/local-file.txt" } },
    { mode: "graphql", graphql: {} },
  ];
  const result = parsePostman(asCollection(modes.map((body, index) => fixtureRequest(String(index), { body }))));
  if (result.kind !== "collection") throw new Error("Expected collection");
  const drafts = result.nodes.map(request);
  expect(drafts.map((node) => node.draft?.config.advanced?.mode)).toEqual(["none", "json", "text", "xml", "html", "form", "multipart", "binary", undefined]);
  expect(drafts[1].draft?.config.bodyText).toBe('{"incomplete":');
  expect(drafts[1].warnings.join(" ")).toMatch(/malformed/);
  expect(drafts[5].draft?.config.advanced?.form).toEqual([{ key: "field", value: "" }, { key: "field", value: "extra", enabled: false }]);
  expect(drafts[6].draft?.config.advanced?.multipart).toEqual([{ key: "field", value: "v" }, { key: "upload" }]);
  expect(JSON.stringify(result)).not.toContain("local-file");
});

test("redacts literal credentials, preserves references and never returns raw uploaded content", () => {
  const result = parsePostman(asCollection([
    { ...fixtureRequest("Redacted", { auth: { type: "bearer", bearer: { token: synth } },
      header: [{ key: "Authorization", value: "Bearer " + synth }],
      body: { mode: "raw", raw: JSON.stringify({ password: synth, note: "editable" }), options: { raw: { language: "json" } } } }),
      event: [{ listen: "prerequest", script: { exec: ["synthetic Script content"] } }], response: [{}] },
    fixtureRequest("Unsupported auth", { auth: { type: "oauth2", oauth2: [{ key: "accessToken", value: synth }] } }),
    fixtureRequest("API key", { auth: { type: "apikey", apikey: { key: "x-custom", value: ref, in: "header" } } }),
    fixtureRequest("Literal alias", { url: url + "/" + synth }),
    fixtureRequest("Dynamic", { url: url + "/{{$randomInt}}" }),
    fixtureRequest("Cookies", { header: [{ key: "Cookie", value: "sid={{sessionToken}}; other=plain" }] }),
  ], { variable: [{ key: "apiToken", value: synth }, { key: "ambiguous", value: "a" }, { key: "ambiguous", value: "b" }] }));
  if (result.kind !== "collection") throw new Error("Expected collection");
  const preview = postmanPreview(result);
  expect(JSON.stringify(preview)).not.toMatch(/synthetic-secret|Script content|editable/);
  expect(preview.nodes).toMatchObject([
    { blocked: false, auth: "bearer", warnings: expect.arrayContaining([expect.stringContaining("Scripts"), expect.stringContaining("cleared")]) },
    { blocked: false, auth: "none", warnings: [expect.stringContaining("Unsupported")] },
    { auth: "api-key", references: ["apiToken"] }, { blocked: true }, { blocked: false, warnings: expect.arrayContaining([expect.stringContaining("Dynamic")]) },
    { blocked: false },
  ]);
  expect(request(result.nodes[5]).draft?.config.advanced?.cookies).toEqual([{ key: "sid", value: "{{sessionToken}}" }, { key: "other", value: "" }]);
  expect(preview.variables.slice(1).every(({ blocked }) => blocked)).toBe(true);
});

test("rejects unsafe structure, invalid versions, unsupported methods and inconsistent URLs", () => {
  expect(() => parsePostman("{bad")).toThrow("valid JSON");
  expect(() => parsePostman(asCollection([], {}, "1.0.0"))).toThrow("v2.0 or v2.1");
  expect(() => parsePostman('{"__proto__":{}}')).toThrow("unsafe");
  expect(() => parsePostman(" ".repeat(MAX_POSTMAN_BYTES + 1))).toThrow("256 KiB");
  const folders = Array.from({ length: 13 }).reduce<unknown[]>((item) => [{ name: "Folder", item }], []);
  expect(() => parsePostman(asCollection(folders))).toThrow("nested folder");
  expect(() => parsePostman(asCollection([{ name: "Ambiguous", item: [], request: url }]))).toThrow("both");
  const result = postmanPreview(parsePostman(asCollection([
    fixtureRequest("Method", { method: "TRACE" }), fixtureRequest("Scheme", { url: "ftp://example.test/" }),
    fixtureRequest("Mismatch", { url: { raw: url + "?x=1", query: [{ key: "x", value: "2" }] } }),
  ])));
  expect(result.nodes.map((node) => node.kind === "request" && node.blocked)).toEqual([true, true, true]);
});

test("environment previews distinguish unset, blank, disabled, duplicate and secret alias rows", () => {
  const document = parsePostman(asEnvironment([{ key: "apiToken", value: synth, type: "secret" }, { key: "alias", value: synth },
    { key: "empty", value: "" }, { key: "unset" }, { key: "off", value: "value", enabled: false },
    { key: "collision", value: 1 }, { key: "collision", value: 2 }]));
  const preview = postmanPreview(document);
  expect(JSON.stringify(preview)).not.toContain(synth);
  expect(preview.variables).toMatchObject([
    { type: "secret", configured: true }, { type: "secret", configured: true }, { unset: false, configured: false },
    { unset: true, enabled: false }, { enabled: false }, { blocked: true }, { blocked: true },
  ]);
});

const projectId = randomUUID();
const access: WorkspaceAccess = { id: randomUUID(), userId: randomUUID(), name: "Fixture", role: "EDITOR", type: "TEAM" };
test("atomic import plan is scoped, preserves sibling order and skips repeated submissions", async () => {
  const doc = parsePostman(asCollection([{ name: "Empty", item: [] }, fixtureRequest("Same"), fixtureRequest("same")]));
  const receipt = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "receipt" });
  const folders = vi.fn();
  const requests = vi.fn();
  const tx = {
    project: { findUnique: vi.fn().mockResolvedValue({ id: projectId }) },
    collection: { findMany: vi.fn().mockResolvedValue([{ name: "fixture" }]), createMany: folders, findUnique: vi.fn().mockResolvedValue(null) },
    savedRequest: { findMany: vi.fn().mockResolvedValue([]), createMany: requests },
    workspaceActivity: { findUnique: receipt, create: vi.fn(), createMany: vi.fn() },
  } as unknown as WorkspaceTransaction;
  const input = { mode: "collection", importId: randomUUID(), container: true, selected: ["2", "1", "0"] };
  expect(await importPostman(tx, access, projectId, doc, input)).toMatchObject({ name: "Fixture (2)", folders: 2, requests: 2 });
  expect(folders.mock.calls[0][0].data).toMatchObject([{ name: "Fixture (2)" }, { name: "Empty" }]);
  expect(requests.mock.calls[0][0].data).toMatchObject([{ name: "Same" }, { name: "same (2)" }]);
  expect(await importPostman(tx, access, projectId, doc, input)).toEqual({ alreadyApplied: true });
  expect(requests).toHaveBeenCalledTimes(1);
  await expect(importPostman(tx, access, projectId, doc, { ...input, container: false, folderId: randomUUID() })).rejects.toHaveProperty("status", 404);
  expect(nextImportName("A", new Set(["a", "a (2)"]))).toBe("A (3)");
});

test("environment merge leaves skipped secrets intact and refuses plaintext fallback", async () => {
  const id = randomUUID();
  const stamp = new Date();
  const encrypted = { iv: "fixture", data: "fixture", tag: "fixture" };
  const payload = { version: 1, entries: [{ id: randomUUID(), name: "apiToken", type: "secret", enabled: true, encrypted }] };
  const update = vi.fn().mockImplementation(({ data }) => ({ id, ...data }));
  const tx = { environment: { findUnique: vi.fn().mockResolvedValue({ id, name: "Fixture", updatedAt: stamp, variables: payload }), update },
    workspaceActivity: { create: vi.fn() } } as unknown as WorkspaceTransaction;
  const incoming: VariableInput[] = [{ name: "apiToken", type: "secret", enabled: true, value: synth },
    { name: "enabled", type: "text", enabled: true, value: "value" }];
  await expect(mergeEnvironmentVariables(tx, access, projectId, id, incoming, false, stamp.toISOString())).resolves.toMatchObject({ imported: 1, skipped: 1 });
  expect(update.mock.calls[0][0].data.variables.entries[0]).toMatchObject({ encrypted });
  vi.stubEnv("STUDIO_ENVIRONMENT_KEY", "");
  try { await expect(mergeEnvironmentVariables(tx, access, projectId, id, incoming, true, stamp.toISOString())).rejects.toThrow("STUDIO_ENVIRONMENT_KEY"); }
  finally { vi.unstubAllEnvs(); }
  expect(update).toHaveBeenCalledTimes(1);
});
