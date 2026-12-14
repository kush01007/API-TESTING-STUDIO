/** Purpose: Requests cancellation for the authenticated caller's development execution. */

import { cancelExecutionFor } from "@/features/playground/execution-control";
import { isObject, playgroundJson, readPlaygroundExecution } from "@/features/playground/playground-server";

export async function POST(request: Request) {
  const input = await readPlaygroundExecution(request, 1024);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  return isObject(input.value.data) && cancelExecutionFor(input.value.userId, input.value.data.id)
    ? playgroundJson({ accepted: true }, 202)
    : playgroundJson({ message: "Could not identify this execution." }, 400);
}
