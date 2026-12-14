/**
 * Purpose: Executes development-only chains with a sandbox check on each resolved request.
 */

import { runWorkflow } from "@/engine/chaining/workflowRunner";
import { MAX_EXECUTION_BYTES } from "@/engine/executor/requestPayload";
import { isObject, playgroundJson, readPlaygroundExecution, validatePlaygroundRequest } from "@/features/playground/playground-server";
import { publicWorkflowResult, validateWorkflow } from "@/features/playground/playground-workflow-server";
import { withExecution } from "@/features/playground/execution-control";
import { recordAutomationRun, savedExecution } from "@/services/automation-runs";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_EXECUTION_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);

  try {
    const { data } = input.value;
    const saved = isObject(data) && data.saved ? await savedExecution(request, input.value, data.saved, "workflows") : undefined;
    const config = validateWorkflow(saved?.definition ?? data);
    if (!config.ok) return playgroundJson({ message: config.message }, config.status);
    const result = await withExecution(request, input.value.userId, (signal) => runWorkflow(config.value, validatePlaygroundRequest, input.value.bindings, signal));
    const safe = publicWorkflowResult(config.value, result, input.value.secretValues);
    if (saved) {
      try { return playgroundJson({ ...safe, runId: await recordAutomationRun(request, input.value, saved.ref, safe) }); }
      catch { return playgroundJson({ ...safe, historyError: "The workflow completed, but history could not be saved." }); }
    }
    return playgroundJson(safe);
  } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceInputError) return playgroundJson({ message: error.message }, 400);
    if (error instanceof RangeError) return playgroundJson({ message: "The chain configuration is too deeply nested or too large." }, 400);
    return playgroundJson({ message: "The chain could not be completed." }, 500);
  }
}
