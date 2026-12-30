/** Purpose: Compares a fresh sandbox response with an authorized, unchanged durable baseline. */

import { executeRequest } from "@/engine/executor/requestExecutor";
import { MAX_EXECUTION_BYTES } from "@/engine/executor/requestPayload";
import { detectRegression } from "@/engine/regression/regressionDetector";
import type { HttpResponse } from "@/engine/types/response.types";
import { withExecution } from "@/features/playground/execution-control";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { executionFingerprint, verifiedSnapshot } from "@/features/playground/regression-receipt";
import { playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest } from "@/features/playground/playground-server";
import { environmentHeader, projectHeader } from "@/features/workspace/environment-data";
import { idOf, object, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { requireRevision } from "@/services/automation.service";
import { baselineScope, checkedRegressionOptions } from "@/services/regression-history";
import { inWorkspace, workspaceNotFound } from "@/services/workspace-access";
import { executionHistoryScope, historyStatus, isHistoricalReplay, writeExecutionHistory } from "@/services/execution-history";
import { historicalRegression } from "@/services/history-replay";
import { historyProjectHeader } from "@/features/workspace/history-data";
import { hostedExecution } from "@/lib/security/outbound-transport";

export async function POST(request: Request) {
  const input = await readPlaygroundExecution(request, MAX_EXECUTION_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { workspaceId, userId, data, bindings, secretValues } = input.value;
  try { return await withExecution(request, input.value, async (signal, permit) => {
    if (!workspaceId) throw workspaceNotFound();
    const body = object(data);
    const replay = isHistoricalReplay(request);
    const projectId = idOf(replay ? request.headers.get(historyProjectHeader) : body.projectId);
    if (request.headers.has(environmentHeader) && request.headers.get(projectHeader) !== projectId) throw workspaceNotFound();
    const baseline = body.id ? await inWorkspace(workspaceId, userId, "edit", (tx) => tx.regressionBaseline.findUniqueOrThrow({
      where: { id: idOf(body.id), ...baselineScope(workspaceId, projectId) },
    }), false) : undefined;
    if (baseline) requireRevision(body.revision, baseline.updatedAt);
    const scope = await executionHistoryScope(request, input.value, replay ? undefined : { kind: "baselines", projectId,
      id: baseline?.id, revision: baseline?.updatedAt.toISOString(), requestId: baseline?.requestId, name: baseline?.name });
    const config = resolvePlaygroundRequest(body.request, bindings, !!input.value.local);
    if (!config.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(config.message) }, config.status);
    const snapshot = (baseline?.snapshot ?? body.snapshot) as unknown as HttpResponse;
    const expected = baseline?.fingerprint ?? (snapshot?.kind === "response" ? verifiedSnapshot(userId, workspaceId, body.receipt, snapshot) : undefined);
    if (!replay && (!expected || executionFingerprint(request, config.value) !== expected)) {
      return playgroundJson({ message: "The request or environment differs from the saved baseline. Restore that configuration or replace the baseline." }, 409);
    }
    const options = checkedRegressionOptions(body.options);
    detectRegression(snapshot, snapshot, options);
    const execution = await executeRequest(config.value, signal, hostedExecution(input.value, scope?.projectId, permit));
    if (execution.kind !== "response") {
      const redact = playgroundRedactor([config.value], secretValues);
      const safe = { ...execution, message: redact.text(execution.message) };
      await writeExecutionHistory(scope, { kind: "REGRESSION", status: historyStatus(safe), durationMs: safe.durationMs,
        request: redact.preview(config.value), configuration: config.value, evidence: { execution: safe, baseline: snapshot },
        replay: historicalRegression(body.request, snapshot, options, secretValues) }).catch(() => undefined);
      return playgroundJson({ message: safe.message }, 422);
    }
    const response = playgroundRedactor([config.value], secretValues, [execution]).response(execution);
    const result = detectRegression(snapshot, response, options);
    const reply = { response, result };
    try {
      const preview = playgroundRedactor([config.value], secretValues, [execution]).preview(config.value);
      const runId = await writeExecutionHistory(scope, {
        kind: "REGRESSION", status: result.status === "REGRESSION" ? "FAIL" : "PASS", durationMs: response.durationMs,
        request: preview, response, configuration: { request: config.value, options }, regressionDetected: result.status === "REGRESSION",
        evidence: { ...reply, baseline: snapshot, options, request: preview },
        replay: historicalRegression(body.request, snapshot, options, secretValues),
      });
      return playgroundJson({ ...reply, runId });
    } catch {
      return playgroundJson({ ...reply, historyError: "The comparison completed, but history could not be saved." });
    }
  }); } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceInputError) return playgroundJson({ message: error.message }, 400);
    return playgroundJson({ message: "Could not compare the saved baseline or the snapshot exceeded its limits." }, 422);
  }
}
