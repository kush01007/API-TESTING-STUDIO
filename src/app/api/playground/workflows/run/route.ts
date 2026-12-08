/**
 * Purpose: Executes development-only chains with a sandbox check on each resolved request.
 */

import { runWorkflow } from "@/engine/chaining/workflowRunner";
import { playgroundJson, readPlaygroundJson, validatePlaygroundRequest } from "@/features/playground/playground-server";
import { publicWorkflowResult, validateWorkflow } from "@/features/playground/playground-workflow-server";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundJson(request, 32 * 1024);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);

  try {
    const config = validateWorkflow(input.value);
    if (!config.ok) return playgroundJson({ message: config.message }, config.status);
    const result = await runWorkflow(config.value, validatePlaygroundRequest);
    return playgroundJson(publicWorkflowResult(config.value, result));
  } catch (error) {
    if (error instanceof RangeError) return playgroundJson({ message: "The chain configuration is too deeply nested or too large." }, 400);
    return playgroundJson({ message: "The chain could not be completed." }, 500);
  }
}
