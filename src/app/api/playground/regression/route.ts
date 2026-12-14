/** Purpose: Compares a fresh sandbox response with an authorized, unchanged durable baseline. */

import { executeRequest } from "@/engine/executor/requestExecutor";
import { MAX_EXECUTION_BYTES } from "@/engine/executor/requestPayload";
import { detectRegression } from "@/engine/regression/regressionDetector";
import type { HttpResponse } from "@/engine/types/response.types";
import { withExecution } from "@/features/playground/execution-control";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { executionFingerprint } from "@/features/playground/regression-receipt";
import { playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest } from "@/features/playground/playground-server";
import { environmentHeader, projectHeader } from "@/features/workspace/environment-data";
import { idOf, object, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { requireRevision, storedJson } from "@/services/automation.service";
import { baselineScope, checkedRegressionOptions } from "@/services/regression-history";
import { inWorkspace, workspaceNotFound } from "@/services/workspace-access";

export async function POST(request: Request) {
  const input = await readPlaygroundExecution(request, MAX_EXECUTION_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { workspaceId, userId, data, bindings, secretValues } = input.value;
  try {
    if (!workspaceId) throw workspaceNotFound();
    const body = object(data);
    const projectId = idOf(body.projectId);
    if (request.headers.has(environmentHeader) && request.headers.get(projectHeader) !== projectId) throw workspaceNotFound();
    const where = { id: idOf(body.id), ...baselineScope(workspaceId, projectId) };
    const baseline = await inWorkspace(workspaceId, userId, "edit", (tx) => tx.regressionBaseline.findUniqueOrThrow({ where }), false);
    requireRevision(body.revision, baseline.updatedAt);
    const config = resolvePlaygroundRequest(body.request, bindings);
    if (!config.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(config.message) }, config.status);
    if (executionFingerprint(request, config.value) !== baseline.fingerprint) {
      return playgroundJson({ message: "The request or environment differs from the saved baseline. Restore that configuration or replace the baseline." }, 409);
    }
    const options = checkedRegressionOptions(body.options);
    const snapshot = baseline.snapshot as unknown as HttpResponse;
    detectRegression(snapshot, snapshot, options);
    const execution = await withExecution(request, userId, (signal) => executeRequest(config.value, signal));
    if (execution.kind !== "response") return playgroundJson({ message: playgroundRedactor([config.value], secretValues).text(execution.message) }, 422);
    const response = playgroundRedactor([config.value], secretValues, [execution]).response(execution);
    const result = detectRegression(snapshot, response, options);
    const reply = { response, result };
    try {
      const finishedAt = new Date();
      await inWorkspace(workspaceId, userId, "edit", async (tx) => {
        const row = await tx.regressionBaseline.findUniqueOrThrow({ where, select: { updatedAt: true } });
        requireRevision(body.revision, row.updatedAt);
        await tx.testRun.create({ data: { projectId, baselineId: baseline.id, definitionRevision: body.revision as string,
          kind: "REGRESSION", status: result.differences.some(({ severity }) => severity === "breaking") ? "FAIL" : "PASS",
          durationMs: response.durationMs, finishedAt, startedAt: new Date(finishedAt.getTime() - response.durationMs),
          evidence: storedJson({ ...reply, baseline: snapshot, options }) } });
      });
    } catch {
      return playgroundJson({ ...reply, historyError: "The comparison completed, but history could not be saved." });
    }
    return playgroundJson(reply);
  } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceInputError) return playgroundJson({ message: error.message }, 400);
    return playgroundJson({ message: "Could not compare the saved baseline or the snapshot exceeded its limits." }, 422);
  }
}
