/**
 * Purpose: Runs authorized chains with network validation after each step is resolved.
 */

import { runWorkflow } from "@/engine/chaining/workflowRunner";
import { MAX_EXECUTION_BYTES } from "@/engine/executor/requestPayload";
import { isObject, playgroundJson, readPlaygroundExecution, validatePlaygroundRequest } from "@/features/playground/playground-server";
import { publicWorkflowResult, validateWorkflow } from "@/features/playground/playground-workflow-server";
import { withExecution } from "@/features/playground/execution-control";
import { recordAutomationRun, savedExecution } from "@/services/automation-runs";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import { executionHistoryScope } from "@/services/execution-history";
import { historicalWorkflow } from "@/services/history-replay";
import { hostedExecution } from "@/lib/security/outbound-transport";
import { externalConfiguration } from "@/lib/security/outbound-config";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_EXECUTION_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);

  try { return await withExecution(request, input.value, async (signal, permit) => {
    const { data } = input.value;
    const saved = isObject(data) && data.saved ? await savedExecution(request, input.value, data.saved, "workflows") : undefined;
    const scope = await executionHistoryScope(request, input.value, saved?.ref);
    const definition = saved?.definition ?? data;
    const config = validateWorkflow(definition);
    if (!config.ok) return playgroundJson({ message: config.message }, config.status);
    const limit = externalConfiguration()?.limits.STEPS ?? 10;
    if (config.value.steps.length > limit) return playgroundJson({ message: `Use at most ${limit} steps on this server.` }, 400);
    const result = await runWorkflow(config.value, (step) => validatePlaygroundRequest(step, !!input.value.local), input.value.bindings, signal, hostedExecution(input.value, scope?.projectId, permit));
    const safe = publicWorkflowResult(config.value, result, input.value.secretValues);
    if (scope) {
      try { return playgroundJson({ ...safe, runId: await recordAutomationRun(scope, safe, config.value, historicalWorkflow(definition, input.value.secretValues)) }); }
      catch { return playgroundJson({ ...safe, historyError: "The workflow completed, but history could not be saved." }); }
    }
    return playgroundJson(safe);
  }); } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceInputError) return playgroundJson({ message: error.message }, 400);
    if (error instanceof RangeError) return playgroundJson({ message: "The chain configuration is too deeply nested or too large." }, 400);
    return playgroundJson({ message: "The chain could not be completed." }, 500);
  }
}
