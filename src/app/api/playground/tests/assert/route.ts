/** Purpose: Runs the current sandbox request with explicitly configured response assertions. */

import { runTest } from "@/engine/runner/testRunner";
import { checkPlaygroundAssertions } from "@/features/playground/playground-assertion-server";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { isObject, playgroundJson, readPlaygroundJson, validatePlaygroundRequest } from "@/features/playground/playground-server";
import { MAX_TEST_CONFIG_BYTES } from "@/features/playground/playground-test-config";
import { publicTestResult } from "@/features/playground/playground-test-result";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundJson(request, MAX_TEST_CONFIG_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  if (!isObject(input.value)) return playgroundJson({ message: "Send a request and its response assertions." }, 400);
  const checked = validatePlaygroundRequest(input.value.request);
  if (!checked.ok) return playgroundJson({ message: checked.message }, checked.status);
  const assertions = checkPlaygroundAssertions(input.value.assertions, checked.value);
  const redact = playgroundRedactor([checked.value]);
  if (!assertions.ok) return playgroundJson({ message: redact.text(assertions.message) }, assertions.status);
  const result = await runTest({ id: "response-assertions", name: "Response assertions", request: checked.value, assertions: assertions.value });
  return playgroundJson({ result: publicTestResult(result, redact) });
}
