/**
 * Purpose: Runs authorized API requests and records redacted historical evidence.
 */

import { executeRequest } from "@/engine/executor/requestExecutor";
import { MAX_EXECUTION_BYTES } from "@/engine/executor/requestPayload";
import type { RequestInspection } from "@/engine/types/response.types";
import { publicInspection, variableStates } from "@/features/playground/request-inspection";
import { approvedSandboxRaster } from "@/features/playground/sandbox-assets";
import { withExecution } from "@/features/playground/execution-control";
import { executionFingerprint, signSnapshot } from "@/features/playground/regression-receipt";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest } from "@/features/playground/playground-server";
import { executionHistoryScope, historyStatus, writeExecutionHistory } from "@/services/execution-history";
import { historicalRequest } from "@/services/history-replay";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import { hostedExecution } from "@/lib/security/outbound-transport";
import { developmentSandbox } from "@/lib/security/outbound-config";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_EXECUTION_BYTES);
  if (!input.ok) return playgroundJson({ kind: "invalid-request", message: input.message, durationMs: 0 }, input.status);
  const { workspaceId, userId, data, bindings, secretValues: secrets } = input.value;
  try {
    return await withExecution(request, input.value, async (signal, permit) => {
      const scope = await executionHistoryScope(request, input.value);
      const config = resolvePlaygroundRequest(data, bindings, !!input.value.local);
      if (!config.ok) {
        const result = { kind: "invalid-request" as const, message: playgroundRedactor([], secrets).text(config.message), durationMs: 0 };
        const runId = await writeExecutionHistory(scope, { kind: "REQUEST", status: "ERROR", durationMs: 0,
          evidence: { execution: result }, replay: { reason: "Fix the validation error in the linked request before sending again." } }).catch(() => undefined);
        return playgroundJson({ ...result, runId }, config.status);
      }
      const capture = request.headers.get("x-studio-capture") === "1";
      let executed: RequestInspection | undefined;
      const result = await executeRequest(config.value, signal, {
        ...hostedExecution(input.value, scope?.projectId, permit),
        raster: developmentSandbox(new URL(config.value.url)) ? approvedSandboxRaster : undefined,
        outgoing: capture || scope ? (prepared, bytes) => {
          executed = publicInspection(config.value, prepared, bytes, secrets, variableStates(data, bindings));
        } : undefined,
      });
      const failure = result.kind === "response" ? undefined : result.failure;
      const status = failure === "rate-limit" ? 429 : failure === "request-limit" ? 413 : failure === "unavailable" ? 503
        : failure === "blocked-destination" ? 400
          : { response: 200, "invalid-request": 400, "network-error": 502, timeout: 504, cancelled: 200 }[result.kind];
      const redact = playgroundRedactor([config.value], secrets, result.kind === "response" ? [result] : []);
      const safe = result.kind === "response" ? redact.response(result) : { ...result, message: redact.text(result.message) };
      let runId;
      let historyError;
      if (scope) {
        try {
          const requestPreview = redact.preview(config.value);
          runId = await writeExecutionHistory(scope, {
            kind: "REQUEST", status: historyStatus(safe), durationMs: safe.durationMs, configuration: config.value,
            request: executed ? { ...requestPreview, url: executed.url } : requestPreview,
            response: safe.kind === "response" ? safe : undefined, evidence: { request: requestPreview, execution: { ...safe, executed } },
            replay: historicalRequest("request", data, config.value, secrets),
          });
        } catch { historyError = "Execution completed, but history could not be saved."; }
      }
      const captureReceipt = workspaceId && capture && safe.kind === "response" && safe.capture?.complete !== false && !safe.capture?.binary
        ? signSnapshot(userId, workspaceId, executionFingerprint(request, config.value), safe) : undefined;
      return playgroundJson({ ...safe, executed, captureReceipt, runId, historyError }, status,
        status === 429 ? { "Retry-After": String(Math.ceil((60_000 - Date.now() % 60_000) / 1000)) } : undefined);
    });
  } catch (error) {
    if (error instanceof Response && ![400, 409, 423, 429, 503].includes(error.status)) return error;
    const message = error instanceof Response ? (await error.json()).message : error instanceof WorkspaceInputError ? error.message : "Could not prepare the execution.";
    return playgroundJson({ kind: "invalid-request", message, durationMs: 0 }, error instanceof Response ? error.status : 400,
      error instanceof Response && error.status === 429 ? { "Retry-After": error.headers.get("Retry-After") ?? "3" } : undefined);
  }
}
