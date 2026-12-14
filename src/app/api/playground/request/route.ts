/**
 * Purpose: Validates and executes sandbox-only playground requests in Next.js development mode.
 */

import { executeRequest } from "@/engine/executor/requestExecutor";
import { withExecution } from "@/features/playground/execution-control";
import { executionFingerprint, signSnapshot } from "@/features/playground/regression-receipt";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest } from "@/features/playground/playground-server";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request);
  const secrets = input.ok ? input.value.secretValues : [];
  const config = input.ok ? resolvePlaygroundRequest(input.value.data, input.value.bindings) : input;
  if (!config.ok) {
    return playgroundJson({ kind: "invalid-request", message: playgroundRedactor([], secrets).text(config.message), durationMs: 0 }, config.status);
  }

  if (!input.ok) return playgroundJson({ kind: "invalid-request", message: input.message, durationMs: 0 }, input.status);
  const result = await withExecution(request, input.value.userId, (signal) => executeRequest(config.value, signal));
  const status = { response: 200, "invalid-request": 400, "network-error": 502, timeout: 504, cancelled: 200 }[result.kind];
  const redact = playgroundRedactor([config.value], secrets, result.kind === "response" ? [result] : []);
  if (result.kind !== "response") return playgroundJson({ ...result, message: redact.text(result.message) }, status);
  const safe = redact.response(result);
  const { workspaceId, userId } = input.value;
  return playgroundJson(workspaceId && request.headers.get("x-studio-capture") === "1"
    ? { ...safe, captureReceipt: signSnapshot(userId, workspaceId, executionFingerprint(request, config.value), safe) } : safe);
}
