/**
 * Purpose: Verifies core HTTP capture, authentication transport, timeouts, and suite classifications.
 */

import { expect, test, vi } from "vitest";
import { executeRequest } from "../../src/engine/executor/requestExecutor";
import { runSuite } from "../../src/engine/runner/suiteRunner";
import type { HttpRequest } from "../../src/engine/types/request.types";
import type { TestCase } from "../../src/engine/types/test.types";

const target = "http://127.0.0.1:4000/api/register";
const request: HttpRequest = { url: target, method: "POST", body: { fixture: true } };

test("captures the status, headers and JSON from a successful request", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ created: true }, {
    status: 201, headers: { "x-test": "created" },
  })));
  expect(await executeRequest(request)).toMatchObject({
    kind: "response", statusCode: 201, bodyFormat: "json", body: { created: true },
    headers: expect.arrayContaining([["x-test", "created"]]), durationMs: expect.any(Number),
  });
});

test("captures a plain-text 4xx response without converting it to a network error", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Bad request", { status: 400 })));
  expect(await executeRequest(request)).toMatchObject({ kind: "response", statusCode: 400, bodyFormat: "text", body: "Bad request" });
});

test("captures HTTP errors and keeps redirects manual", async () => {
  const fetch = vi.fn(async (outgoing: Request) => {
    expect(await outgoing.json()).toEqual({ fixture: true });
    return Response.json({ message: "Email is required" }, { status: 500 });
  });
  vi.stubGlobal("fetch", fetch);
  expect(await executeRequest(request)).toMatchObject({ kind: "response", statusCode: 500, bodyFormat: "json", body: { message: "Email is required" } });
  expect(fetch).toHaveBeenCalledWith(expect.any(Request), expect.objectContaining({ redirect: "manual" }));
});

test.each([
  [{ type: "bearer", token: "test-token" }, "authorization", "Bearer test-token"],
  [{ type: "basic", username: "example", password: "fixture" }, "authorization", "Basic ZXhhbXBsZTpmaXh0dXJl"],
  [{ type: "api-key", name: "x-api-key", location: "header", value: "key-value" }, "x-api-key", "key-value"],
] as const)("sends configured authentication headers", async (auth, name, value) => {
  const fetch = vi.fn(async (outgoing: Request) => {
    expect(outgoing.headers.get(name)).toBe(value);
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetch);
  expect(await executeRequest({ ...request, auth })).toMatchObject({ kind: "response", statusCode: 200 });
});

test("encodes a query key and preserves existing parameters", async () => {
  const fetch = vi.fn(async (outgoing: Request) => {
    expect([...new URL(outgoing.url).searchParams]).toEqual([["count", "1"], ["api_key", "a+b&c"]]);
    return new Response("{broken", { headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetch);
  expect(await executeRequest({ ...request, url: `${target}?count=1`, auth: { type: "api-key", location: "query", name: "api_key", value: "a+b&c" } }))
    .toMatchObject({ kind: "response", body: "{broken", bodyFormat: "text" });
});

test("distinguishes a network failure from a timeout", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connection refused")));
  expect(await executeRequest(request)).toMatchObject({ kind: "network-error" });
  vi.stubGlobal("fetch", vi.fn((_request: Request, { signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
    const guard = setTimeout(() => reject(new Error("no abort")), 500);
    signal.addEventListener("abort", () => { clearTimeout(guard); reject(signal.reason); }, { once: true });
  })));
  expect(await executeRequest({ ...request, timeoutMs: 10 })).toMatchObject({ kind: "timeout" });
});

test("suites continue after an assertion failure or invalid test", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 500 })).mockResolvedValueOnce(Response.json({}, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  const fixture: TestCase = { id: "first", name: "fixture", request, assertions: [{ type: "status", expected: 201 }] };
  const suite = await runSuite([fixture, { ...fixture, id: "invalid", assertions: [] }, { ...fixture, id: "last" }]);
  expect(suite.results.map((result) => result.status)).toEqual(["FAIL", "ERROR", "PASS"]);
  expect(suite.summary).toMatchObject({ total: 3, passed: 1, failed: 1, errors: 1 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("waits for each request in order and continues after a network error", async () => {
  let finishFirst: (response: Response) => void = () => {};
  const first = new Promise<Response>((resolve) => { finishFirst = resolve; });
  const fetch = vi.fn().mockReturnValueOnce(first)
    .mockRejectedValueOnce(new Error("disconnected")).mockResolvedValueOnce(Response.json({}, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  const tests = ["first", "second", "third"].map((id): TestCase => ({
    id, name: id, request: { ...request, url: `${target}/${id}` }, assertions: [{ type: "status", expected: 201 }],
  }));
  const running = runSuite(tests);
  expect(fetch).toHaveBeenCalledTimes(1);
  finishFirst(Response.json({}, { status: 400 }));
  const suite = await running;
  expect(fetch.mock.calls.map(([outgoing]) => new URL(outgoing.url).pathname.split("/").at(-1))).toEqual(["first", "second", "third"]);
  expect(suite.results).toMatchObject([{ status: "FAIL" }, { status: "ERROR", error: { kind: "network-error" } }, { status: "PASS" }]);
  expect(suite.summary).toMatchObject({ total: 3, passed: 1, failed: 1, errors: 1 });
});
