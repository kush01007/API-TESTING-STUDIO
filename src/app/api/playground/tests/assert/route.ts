/** Purpose: Runs the current sandbox request with explicitly configured response assertions. */

import { runTest } from "@/engine/runner/testRunner";
import { checkPlaygroundAssertions } from "@/features/playground/playground-assertion-server";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { isObject, playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest } from "@/features/playground/playground-server";
import { MAX_EXECUTION_BYTES } from "@/engine/executor/requestPayload";
import { publicTestResult } from "@/features/playground/playground-test-result";
import { withExecution } from "@/features/playground/execution-control";
import { executionHistoryScope, writeExecutionHistory } from "@/services/execution-history";
import { historicalRequest } from "@/services/history-replay";
import { hostedExecution } from "@/lib/security/outbound-transport";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_EXECUTION_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { data, bindings, secretValues } = input.value;
  if (!isObject(data)) return playgroundJson({ message: "Send a request and its response assertions." }, 400);
  try { return await withExecution(request, input.value, async (signal, permit) => {
  const scope = await executionHistoryScope(request, input.value);
  const checked = resolvePlaygroundRequest(data.request, bindings, !!input.value.local);
  if (!checked.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(checked.message) }, checked.status);
  const assertions = checkPlaygroundAssertions(data.assertions, checked.value);
  const redact = playgroundRedactor([checked.value], secretValues);
  if (!assertions.ok) return playgroundJson({ message: redact.text(assertions.message) }, assertions.status);
  const result = await runTest({ id: "response-assertions", name: "Response assertions", request: checked.value, assertions: assertions.value },
    signal, hostedExecution(input.value, scope?.projectId, permit));
  const output = playgroundRedactor([checked.value], secretValues, result.response ? [result.response] : []);
  const safe = publicTestResult(result, output);
  if (scope) {
    try {
      const preview = output.preview(checked.value);
      const runId = await writeExecutionHistory(scope, {
        kind: "ASSERTION", status: safe.status, durationMs: safe.durationMs, request: preview, response: safe.response ?? undefined,
        configuration: { request: checked.value, assertions: assertions.value }, replay: historicalRequest("assert", data, checked.value, secretValues),
        cases: [{ position: 0, name: safe.name, status: safe.status, durationMs: safe.durationMs, response: safe.response,
          assertions: safe.assertionResults, details: { ...safe, request: preview } }],
      });
      return playgroundJson({ result: safe, runId });
    } catch { return playgroundJson({ result: safe, historyError: "Assertions completed, but history could not be saved." }); }
  }
  return playgroundJson({ result: safe });
  }); } catch (error) {
    if (error instanceof Response) return error;
    return playgroundJson({ message: error instanceof WorkspaceInputError ? error.message : "Could not prepare the assertions." }, 400);
  }
}
