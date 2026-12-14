/** Regression checks for cross-tool credential redaction. Uses synthetic data only. */
import { describe, expect, it } from "vitest";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { publicTestResult } from "@/features/playground/playground-test-result";
import type { HttpRequest } from "@/engine/types/request.types";
import type { HttpResponse } from "@/engine/types/response.types";
import type { TestResult } from "@/engine/types/result.types";

const request: HttpRequest = { method: "POST", url: "http://127.0.0.1:4000/fixture" };
const response = (body: HttpResponse["body"], headers: HttpResponse["headers"] = []): HttpResponse => ({
  kind: "response", statusCode: 200, bodyFormat: "json", body, headers, durationMs: 5,
});
const mask = "[redacted]";

describe("Quality Phase 3 — cross-tool credential evidence", () => {
  it("masks an authored password echoed under an unrelated response key", () => {
    const captured = response({ echo: "fixture-password-987", ok: true });
    const redactor = playgroundRedactor([{ ...request, body: { password: "fixture-password-987" } }]);
    expect(redactor.response(captured).body).toEqual({ echo: mask, ok: true });
  });
  it("collects nested issued tokens and masks aliases, messages and encoded copies", () => {
    const secret = "fixture/issued+token";
    const captured = response({ auth: { accessToken: secret }, alias: secret, message: `Received ${secret}`,
      encoded: encodeURIComponent(secret), data: { id: 41 } });
    const safe = playgroundRedactor([request], [], [captured]).response(captured);
    expect(safe.body).toEqual({ auth: { accessToken: mask }, alias: mask, message: `Received ${mask}`, encoded: mask, data: { id: 41 } });
  });
  it("masks recognized response header values echoed in JSON", () => {
    const captured = response({ echo: "fixture-response-credential" }, [["authorization", "Bearer fixture-response-credential"]]);
    const safe = playgroundRedactor([request], [], [captured]).response(captured);
    expect(safe.body).toEqual({ echo: mask });
    expect(safe.headers).toEqual([["authorization", mask]]);
  });
  it("recognizes a custom API-key field regardless of request ordering", () => {
    const redactor = playgroundRedactor([{ ...request, body: { "x-tenant-key": "fixture-body-key", echo: "fixture-body-key" } },
      { ...request, auth: { type: "api-key", location: "header", name: "x-tenant-key", value: "fixture-header-key" } }]);
    expect(redactor.body({ echo: "fixture-body-key", other: "fixture-header-key" })).toEqual({ echo: mask, other: mask });
  });
  it("does not mask unrelated booleans or numbers from invalid-type generated cases", () => {
    const redactor = playgroundRedactor([{ ...request, body: { password: false } }, { ...request, body: { password: 0 } }]);
    expect(redactor.body({ ok: false, count: 0, password: false })).toEqual({ ok: false, count: 0, password: mask });
  });
  it("keeps test identity and verdict while masking assertion evidence", () => {
    const secret = "fixture-issued-credential";
    const captured = response({ token: secret, echo: secret });
    const result: TestResult = { testId: "case-1", name: "Echo test", status: "FAIL", durationMs: 5, response: captured,
      assertionResults: [{ type: "body", passed: false, path: ["echo"], expected: "expected", actual: secret, message: `Received ${secret}` }] };
    const safe = publicTestResult(result, playgroundRedactor([request], [], [captured]));
    expect(safe.testId).toBe("case-1");
    expect(safe.status).toBe("FAIL");
    expect(safe.assertionResults[0]).toMatchObject({ actual: mask, message: `Received ${mask}` });
    expect(JSON.stringify(safe)).not.toContain(secret);
  });
  it("retains ordinary session counters and response metadata", () => {
    const captured = response({ sessionCount: 3, status: "ok", value: false });
    expect(playgroundRedactor([request], [], [captured]).response(captured)).toEqual(captured);
  });
});
