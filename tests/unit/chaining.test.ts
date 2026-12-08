/** Purpose: Verifies workflow extraction, typed substitution, isolation, and early stops. */

import { expect, test, vi } from "vitest";
import { runWorkflow } from "@/engine/chaining/workflowRunner";
import type { WorkflowStep } from "@/engine/types/workflow.types";
import { workflowStepDraft } from "@/features/playground/playground-workflow";
import type { HttpRequest } from "@/engine/types/request.types";

const url = "http://127.0.0.1:4000/test";
const first: WorkflowStep = {
  id: "first", name: "Fetch values", request: { url, method: "GET" },
  assertions: [{ type: "status", expected: 200 }],
  extract: [{ name: "id", path: "body.products.0.id" }, { name: "tag", path: "headers.x-tag" }],
};
const second: WorkflowStep = {
  id: "second", name: "Use values", request: {
    url: `${url}/{{id}}?tag={{tag}}`, method: "POST", headers: { "X-Tag": "{{tag}}" }, body: { id: "{{id}}" },
  },
  assertions: [{ type: "status", expected: 201 }],
};

test("substitutes encoded URLs, header values, and typed bodies, and isolates variables between runs", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ products: [{ id: 42 }] }, { headers: { "X-Tag": "abc & def" } }))
    .mockResolvedValueOnce(Response.json({ id: 42 }, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  const result = await runWorkflow({ timeoutMs: 5000, steps: [first, second] });
  expect(result.status).toBe("PASS");
  expect(result.steps[0].variables.map(({ value }) => value)).toEqual([42, "abc & def"]);
  const resolved = fetch.mock.calls[1][0] as Request;
  expect(new URL(resolved.url).pathname).toBe("/test/42");
  expect(new URL(resolved.url).searchParams.get("tag")).toBe("abc & def");
  expect(resolved.headers.get("X-Tag")).toBe("abc & def");
  expect(await resolved.json()).toEqual({ id: 42 });

  const next = await runWorkflow({ timeoutMs: 5000, steps: [second] });
  expect(next.steps[0]).toMatchObject({ status: "ERROR", message: expect.stringContaining("id") });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("skips downstream requests after a failed assertion or an invalid extraction", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({}, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ products: [{ id: 42 }] }));
  vi.stubGlobal("fetch", fetch);
  const failed = await runWorkflow({ timeoutMs: 5000, steps: [first, second] });
  expect(failed.steps.map(({ status }) => status)).toEqual(["FAIL", "SKIPPED"]);

  const bad: WorkflowStep = { ...first, extract: [{ name: "id", path: "body.products.1.id" }] };
  const invalid = await runWorkflow({ timeoutMs: 5000, steps: [bad, second] });
  expect(invalid.steps.map(({ status }) => status)).toEqual(["ERROR", "SKIPPED"]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("caps a long step by the chain-wide timeout and skips later requests", async () => {
  vi.spyOn(performance, "now").mockReturnValue(100);
  const fetch = vi.fn((_request: Request, { signal }: { signal: AbortSignal }) => new Promise<Response>((_resolve, reject) => {
    const guard = setTimeout(() => reject(new Error("no abort signal")), 500);
    signal.addEventListener("abort", () => { clearTimeout(guard); reject(signal.reason); }, { once: true });
  }));
  vi.stubGlobal("fetch", fetch);
  try {
    const result = await runWorkflow({ timeoutMs: 10, steps: [first, second] });
    expect(result.steps).toMatchObject([{ status: "ERROR", message: expect.stringContaining("total timeout") }, { status: "SKIPPED" }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    vi.restoreAllMocks();
  }
});

test("copies a request into an editable step draft without sharing credentials or nested data", () => {
  const auth = { type: "bearer", token: "auth-fixture" } as const;
  const headers = { "x-tag": "fixture" };
  const body = { tags: ["original"] };
  const request: HttpRequest = { url: `${url}?tag=abc`, method: "POST", headers, body, auth, timeoutMs: 2345 };
  const draft = workflowStepDraft({ id: "copied", name: "Copied", request, assertions: [] });
  expect(draft).toMatchObject({ url: request.url, method: "POST", expected: "", timeout: "2345", auth: { value: "auth-fixture" } });
  expect(JSON.parse(draft.headers)).toEqual(headers);
  expect(JSON.parse(draft.body)).toEqual(body);
  draft.auth.value = "edited";
  draft.headers = "{}";
  body.tags[0] = "changed upstream";
  expect(auth.token).toBe("auth-fixture");
  expect(headers["x-tag"]).toBe("fixture");
  expect(JSON.parse(draft.body)).toEqual({ tags: ["original"] });
});
