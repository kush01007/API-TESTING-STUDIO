/** Purpose: Checks cancellation, dependent step verdicts, and safe saved automation boundaries. */

import { expect, test, vi } from "vitest";
import { POST as send } from "@/app/api/playground/request/route";
import { POST as cancel } from "@/app/api/playground/cancel/route";
import { runSuite } from "@/engine/runner/suiteRunner";
import { runWorkflow } from "@/engine/chaining/workflowRunner";
import type { WorkflowStep } from "@/engine/types/workflow.types";
import { manualCases, reusableRequest } from "@/services/automation-definitions";
import { signSnapshot, verifiedSnapshot } from "@/features/playground/regression-receipt";
import { executionFingerprint } from "@/features/playground/regression-receipt";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ currentUser: async () => ({ id: "disposable-account", emailVerified: true }) }));

const target = "http://127.0.0.1:4000/api/products";
const first: WorkflowStep = { id: "first", name: "Read product", request: { method: "GET", url: target },
  assertions: [{ type: "status", expected: 200 }], extract: [{ name: "productId", path: "body.id" }] };

function pendingFetch() {
  return vi.fn((_input: Request, { signal }: { signal: AbortSignal }) => new Promise<Response>((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
}

test("cancels real outbound fetch from the authenticated cancel route", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const id = crypto.randomUUID();
  const headers = { Origin: "http://localhost", "X-Studio-Request": "1", "Content-Type": "application/json", "x-studio-execution": id };
  const fetch = pendingFetch();
  vi.stubGlobal("fetch", fetch);
  const reply = send(new Request("http://localhost/api/playground/request", { method: "POST", headers, body: JSON.stringify(first.request) }));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  expect((await cancel(new Request("http://localhost/api/playground/cancel", { method: "POST", headers, body: JSON.stringify({ id }) }))).status).toBe(202);
  expect(await (await reply).json()).toMatchObject({ kind: "cancelled" });
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
});

test("cancels the in-flight case and skips pending suite cases", async () => {
  const controller = new AbortController();
  const fetch = pendingFetch();
  vi.stubGlobal("fetch", fetch);
  const running = runSuite([{ ...first }, { ...first, id: "next" }], controller.signal);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  controller.abort();
  const result = await running;
  expect(result.results.map(({ status }) => status)).toEqual(["CANCELLED", "SKIPPED"]);
  expect(result.summary).toMatchObject({ cancelled: 1, skipped: 1 });
  expect(fetch).toHaveBeenCalledOnce();
});

test("continues only independent workflow steps after opted-in failure", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 404 })).mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetch);
  const result = await runWorkflow({ timeoutMs: 5000, steps: [
    { ...first, continueOnFailure: true }, { ...first, id: "dependent", request: { method: "GET", url: `${target}/{{productId}}` } },
    { ...first, id: "independent", extract: [] },
  ] }, undefined, { values: new Map([["productId", "stale-fallback"]]) });
  expect(result.status).toBe("FAIL");
  expect(result.steps.map(({ status }) => status)).toEqual(["FAIL", "SKIPPED", "PASS"]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("prevents further steps when a continuing workflow is cancelled", async () => {
  const controller = new AbortController();
  const fetch = pendingFetch();
  vi.stubGlobal("fetch", fetch);
  const running = runWorkflow({ timeoutMs: 5000, steps: [{ ...first, continueOnFailure: true }, { ...first, id: "next" }] },
    undefined, undefined, controller.signal);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  controller.abort();
  const result = await running;
  expect(result.status).toBe("CANCELLED");
  expect(result.steps.map(({ status }) => status)).toEqual(["CANCELLED", "SKIPPED"]);
});

test("keeps template references but rejects literal credentials in saved definitions", () => {
  expect(reusableRequest({ ...first.request, auth: { type: "bearer", token: "{{workflowToken}}" } }).auth)
    .toEqual({ type: "bearer", token: "{{workflowToken}}" });
  expect(() => reusableRequest({ ...first.request, headers: { Authorization: "Bearer synthetic-literal" } })).toThrow(/credentials/);
  expect(() => manualCases([{ ...first, assertions: [{ type: "body", path: ["token"], expected: "literal" }] }])).toThrow(/sensitive/);
  expect(reusableRequest({ ...first.request, url: "https://outside.example.test" }).url).toBe("https://outside.example.test");
  expect(() => reusableRequest({ ...first.request, url: "file:///local-fixture" })).toThrow("HTTP or HTTPS");
});

test("binds regression receipts to the actor, tenant and exact redacted evidence", () => {
  const snapshot = { kind: "response" as const, statusCode: 200, durationMs: 4, headers: [], body: { ok: true } };
  const fingerprint = executionFingerprint(new Request("http://localhost"), first.request);
  const receipt = signSnapshot("owner", "team", fingerprint, snapshot);
  expect(verifiedSnapshot("owner", "team", receipt, snapshot)).toBe(fingerprint);
  expect(verifiedSnapshot("owner", "different-team", receipt, snapshot)).toBeUndefined();
  expect(verifiedSnapshot("other", "team", receipt, snapshot)).toBeUndefined();
  expect(verifiedSnapshot("owner", "team", receipt, { ...snapshot, body: { ok: false } })).toBeUndefined();
});
