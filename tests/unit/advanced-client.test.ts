/** Purpose: Covers bounded advanced request transport, draft persistence and safe response evidence. */

import { expect, test, vi } from "vitest";
import { evaluateAssertions } from "../../src/engine/assertions/assertionEngine";
import { resolveRequest } from "../../src/engine/chaining/variableResolver";
import { executeRequest, MAX_RESPONSE_BYTES } from "../../src/engine/executor/requestExecutor";
import { checkedPayload, MAX_UPLOAD_BYTES, prepareHttpRequest } from "../../src/engine/executor/requestPayload";
import type { HttpRequest } from "../../src/engine/types/request.types";
import { playgroundRedactor } from "../../src/features/playground/playground-output-redaction";
import { buildRequestDraft, newRequestDraft, serializeRequestDraft } from "../../src/features/playground/request-draft";
import { safeHtmlDocument } from "../../src/features/workbench/safe-response-preview";
import { applyPathParameters, pathParameters } from "../../src/features/workspace/path-template";
import { importOperations } from "../../src/lib/imports/openApiMapping";
import { importedRequestValues } from "../../src/lib/imports/imported-request-values";

const target = "http://127.0.0.1:4000/api/register";
const file = { name: "fixture.txt", mediaType: "text/plain", base64: "YWJj" };
const request: HttpRequest = { method: "POST", url: target };

test("path placeholders ignore variables, query, and the authority and encode values only once", () => {
  const template = "{{baseUrl}}/api/:id/{slug}/{{environment}}?query={ignored}";
  expect(pathParameters(template)).toEqual(["id", "slug"]);
  expect(applyPathParameters(template, [{ key: "id", value: "a/b +%" }, { key: "slug", value: "{{publicSlug}}" }]))
    .toBe("{{baseUrl}}/api/a%2Fb%20%2B%25/{{publicSlug}}/{{environment}}?query={ignored}");
  expect(() => applyPathParameters(template, [{ key: "id", value: ".." }])).toThrow("dot segment");
  expect(() => applyPathParameters(template, [])).toThrow("path parameter id");
  expect(() => resolveRequest({ ...request, url: target + "/{{segment}}" }, new Map([["segment", ".."]]))).toThrow("dot segment");
});

test("non-JSON values use the same environment resolver, cookie header and measured body preparation", async () => {
  const resolved = resolveRequest({
    ...request, cookies: [{ key: "fixture", value: "{{cookie}}" }],
    payload: { kind: "form", fields: [{ key: "one", value: "{{value}}" }, { key: "one", value: "two words" }] },
  }, new Map([["value", "a&b"], ["cookie", "test%2Fcookie"]]));
  const { outgoing, requestBytes } = await prepareHttpRequest(resolved);
  expect(outgoing.headers.get("cookie")).toBe("fixture=test%2Fcookie");
  expect(outgoing.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
  const content = await outgoing.text();
  expect(content).toBe("one=a%26b&one=two+words");
  expect(requestBytes).toBe(content.length);
});

test("multipart regenerates boundaries and checks conflicting content types, cookies, malformed XML and file limits", async () => {
  const payload = { kind: "multipart", parts: [{ key: "name", value: "note" }, { key: "file", file }] } as const;
  const multipart = { kind: payload.kind, parts: [...payload.parts] };
  const { outgoing } = await prepareHttpRequest({ ...request, payload: multipart, headers: { "Content-Type": "multipart/form-data; boundary=stale" } });
  expect(outgoing.headers.get("content-type")).toMatch(/^multipart\/form-data; boundary=(?!stale)/);
  const form = await outgoing.formData();
  expect(form.get("name")).toBe("note");
  expect(await (form.get("file") as File).text()).toBe("abc");
  expect(await prepareHttpRequest({ ...request, payload: { kind: "binary", file } }).then(({ requestBytes }) => requestBytes)).toBe(3);
  await expect(prepareHttpRequest({ ...request, payload: multipart, headers: { "Content-Type": "text/plain" } })).rejects.toThrow("conflicting Content-Type");
  await expect(prepareHttpRequest({ ...request, cookies: [{ key: "name", value: "bad cookie" }] })).rejects.toThrow("Percent-encode");
  await expect(prepareHttpRequest({ ...request, payload: { kind: "xml", text: "<root><element></root>" } })).rejects.toThrow("XML");
  expect(() => checkedPayload(multipart, false)).toThrow("kept in memory");
  const large = { ...file, base64: Buffer.alloc(MAX_UPLOAD_BYTES).toString("base64") };
  expect(() => checkedPayload({ kind: "multipart", parts: [{ key: "large", file: large }, { key: "small", file }] })).toThrow("in total");
});

test("saving unfinished mode drafts retains safe values and never persists selected files or literal credentials", () => {
  const draft = { ...newRequestDraft(), url: target, method: "POST" as const, bodyText: "{ unfinished", advanced: {
    mode: "binary" as const, binary: { file, selection: "selection-id" },
    text: { xml: "<name>Draft</name>", text: "password=literal-secret" },
    cookies: [{ key: "session", value: "cookie-secret" }, { key: "auth", value: "{{secretCookie}}", enabled: false }],
  } };
  expect(buildRequestDraft(draft).payload).toEqual({ kind: "binary", file });
  const saved = serializeRequestDraft(draft);
  expect(saved.config).toMatchObject({ bodyText: "{ unfinished", advanced: { binary: {}, text: { xml: "<name>Draft</name>" },
    cookies: [{ key: "session", value: "" }, { key: "auth", value: "{{secretCookie}}", enabled: false }] } });
  for (const secret of [file.name, file.base64, "selection-id", "literal-secret", "cookie-secret"]) expect(JSON.stringify(saved)).not.toContain(secret);
  expect(() => buildRequestDraft({ ...draft, advanced: saved.config.advanced })).toThrow("Select a binary file");
});

test("text captures redact credentials, split same-name cookies and keep useful flags", async () => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(() => {
    const response = new Response("<root><password><![CDATA[xml-secret]]></password><echo>xml-secret cookie-secret</echo></root>", { headers: { "content-type": "application/xml" } });
    response.headers.append("set-cookie", "session=cookie-secret; HttpOnly; SameSite=Strict");
    response.headers.append("set-cookie", "session=other-secret; Secure");
    return response;
  }));
  const capture = await executeRequest(request);
  if (capture.kind !== "response") throw new Error(capture.kind);
  const result = playgroundRedactor([request], [], [capture]).response(capture);
  expect(result.cookies).toEqual([{ name: "session", attributes: ["HttpOnly", "SameSite=Strict"] }, { name: "session", attributes: ["Secure"] }]);
  expect(result.body).toBe("<root><password><![CDATA[[redacted]]]></password><echo>[redacted] [redacted]</echo></root>");
  expect(JSON.stringify(result)).not.toMatch(/xml-secret|cookie-secret|other-secret/);
});

test("text evidence supports whole-body checks, while overflow and file responses only expose metadata", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response("ordinary text"))
    .mockResolvedValueOnce(new Response("x".repeat(MAX_RESPONSE_BYTES + 1)))
    .mockResolvedValueOnce(new Response("opaque echoed content", { headers: { "x-fixture": "opaque echoed content" } })));
  const text = await executeRequest(request);
  const large = await executeRequest(request);
  const upload = await executeRequest({ ...request, payload: { kind: "binary", file } });
  if (text.kind !== "response" || large.kind !== "response" || upload.kind !== "response") throw new Error("Expected HTTP captures");
  expect(evaluateAssertions(text, [{ type: "body", expected: "ordinary text" }, { type: "type", expected: "string" }]).passed).toBe(true);
  expect(evaluateAssertions(text, [{ type: "required-field", path: ["name"] }]).results[0].message).toContain("needs a JSON response");
  expect(large).toMatchObject({ capture: { complete: false, bytes: MAX_RESPONSE_BYTES }, body: "" });
  expect(upload).toMatchObject({ capture: { withheld: true, binary: true }, body: "", headers: [], requestBytes: 3 });
  expect(evaluateAssertions(upload, [{ type: "status", expected: 200 }]).passed).toBe(true);
  expect(evaluateAssertions(upload, [{ type: "body", expected: "" }]).passed).toBe(false);
});

test("safe HTML rebuilds only attribute-free presentation tags under a network-blocking CSP", () => {
  const document = safeHtmlDocument('<main class="fixture"><h1>Heading</h1><script>Script sample</script><img src="/fixture.png"><p>Body text</p></main>');
  expect(document).toContain("default-src 'none'");
  expect(document).toContain("<main><h1>Heading</h1><p>Body text</p></main>");
  expect(document).not.toMatch(/class="fixture"|Script sample|fixture\.png/);
});

test("Workbench OpenAPI imports keep editable path values and multipart placeholders with legacy mapping unchanged", () => {
  const source = JSON.stringify({
    openapi: "3.0.3", info: { title: "Transport fixture", version: "1" },
    paths: { "/api/records/{id}": { post: { parameters: [
      { in: "path", name: "id", required: true, schema: { type: "string", example: "a/b" } },
      { in: "cookie", name: "fixture", schema: { type: "string", example: "disposable-cookie" } },
    ], requestBody: { content: { "multipart/form-data": { schema: { type: "object", properties: {
      note: { type: "string", example: "A note" }, file: { type: "string", format: "binary" },
    } } } } }, responses: { 201: { description: "Created" } } } } },
  });
  const [operation] = importOperations(source, "json", true);
  const draft = importedRequestValues(operation, "http://127.0.0.1:4000");
  expect(draft.url).toBe("http://127.0.0.1:4000/api/records/{id}");
  expect(draft.advanced).toEqual({ mode: "multipart", multipart: [{ key: "note", value: "A note" }, { key: "file" }],
    path: [{ key: "id", value: "a/b" }], cookies: [{ key: "fixture", value: "disposable-cookie" }] });
  const [legacy] = importOperations(source, "json");
  expect(legacy.advancedBody).toBeUndefined();
  expect(legacy.warnings).toContain("This operation has no application/json request body to prefill.");
});
