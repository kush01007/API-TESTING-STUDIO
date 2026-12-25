/** Purpose: Requests cancellation of an execution owned by the authenticated caller and workspace. */

import { cancelExecutionFor } from "@/features/playground/execution-control";
import { isObject, playgroundJson, readPlaygroundExecution } from "@/features/playground/playground-server";

export async function POST(request: Request) {
  const input = await readPlaygroundExecution(request, 1024);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  try {
    return isObject(input.value.data) && await cancelExecutionFor(input.value, input.value.data.id)
      ? playgroundJson({ accepted: true }, 202)
      : playgroundJson({ message: "Could not identify this execution in the workspace." }, 400);
  } catch (error) {
    return error instanceof Response ? error : playgroundJson({ message: "Could not cancel the execution." }, 503);
  }
}
