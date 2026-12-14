/** Purpose: Runs the current sandbox request with explicitly configured response assertions. */

import { runTest } from "@/engine/runner/testRunner";
import { checkPlaygroundAssertions } from "@/features/playground/playground-assertion-server";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { isObject, playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest } from "@/features/playground/playground-server";
import { MAX_TEST_CONFIG_BYTES } from "@/features/playground/playground-test-config";
import { publicTestResult } from "@/features/playground/playground-test-result";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_TEST_CONFIG_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { data, bindings, secretValues } = input.value;
  if (!isObject(data)) return playgroundJson({ message: "Send a request and its response assertions." }, 400);
  const checked = resolvePlaygroundRequest(data.request, bindings);
  if (!checked.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(checked.message) }, checked.status);
  const assertions = checkPlaygroundAssertions(data.assertions, checked.value);
  const redact = playgroundRedactor([checked.value], secretValues);
  if (!assertions.ok) return playgroundJson({ message: redact.text(assertions.message) }, assertions.status);
  const result = await runTest({ id: "response-assertions", name: "Response assertions", request: checked.value, assertions: assertions.value });
  return playgroundJson({ result: publicTestResult(result, playgroundRedactor([checked.value], secretValues, result.response ? [result.response] : [])) });
}
