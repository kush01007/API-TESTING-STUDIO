/** Purpose: Prepares and redacts a scoped request without sending it. */

import { MAX_EXECUTION_BYTES, prepareHttpRequest } from "@/engine/executor/requestPayload";
import { publicInspection, variableStates } from "@/features/playground/request-inspection";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest } from "@/features/playground/playground-server";

export async function POST(request: Request) {
  const input = await readPlaygroundExecution(request, MAX_EXECUTION_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { data, bindings, secretValues } = input.value;
  const variables = variableStates(data, bindings);
  const config = resolvePlaygroundRequest(data, bindings, !!input.value.local);
  if (!config.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(config.message), variables }, config.status);
  try {
    const { outgoing, requestBytes } = await prepareHttpRequest(config.value);
    return playgroundJson({ inspection: publicInspection(config.value, outgoing, requestBytes, secretValues, variables) });
  } catch { return playgroundJson({ message: "Could not prepare the request. Review its configuration.", variables }, 400); }
}
