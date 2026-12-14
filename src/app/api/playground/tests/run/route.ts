/**
 * Purpose: Runs one regenerated sandbox test or the full verified playground suite.
 */

import { runSuite } from "@/engine/runner/suiteRunner";
import { runTest } from "@/engine/runner/testRunner";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { isObject, playgroundJson, readPlaygroundExecution, validatePlaygroundRequest } from "@/features/playground/playground-server";
import { MAX_TEST_CONFIG_BYTES } from "@/features/playground/playground-test-config";
import { preparePlaygroundTests } from "@/features/playground/playground-test-server";
import { publicTestResult } from "@/features/playground/playground-test-result";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_TEST_CONFIG_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { data, bindings, secretValues } = input.value;
  if (!isObject(data)) return playgroundJson({ message: "The execution configuration must be a JSON object." }, 400);

  // Regenerate cases from validated request rules and the optional sample response expectations.
  const generated = preparePlaygroundTests(data.config, bindings);
  if (!generated.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(generated.message) }, generated.status);

  const { testId } = data;
  const tests = testId === undefined ? generated.value : generated.value.filter((test) => test.id === testId);
  if (tests.length === 0) return playgroundJson({ message: "Select an ID from the generated test cases." }, 400);

  // Check the entire selected set before either runner can send a request. The executor never follows redirects.
  for (const test of tests) {
    const checked = validatePlaygroundRequest(test.request);
    if (!checked.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(checked.message) }, checked.status);
    test.request = checked.value;
  }

  const requests = generated.value.map((test) => test.request);
  if (testId !== undefined) {
    const result = await runTest(tests[0]);
    return playgroundJson({ result: publicTestResult(result, playgroundRedactor(requests, secretValues, result.response ? [result.response] : [])) });
  }
  const suite = await runSuite(tests);
  const redact = playgroundRedactor(requests, secretValues, suite.results.flatMap((result) => result.response ? [result.response] : []));
  return playgroundJson({ ...suite, results: suite.results.map((result) => publicTestResult(result, redact)) });
}
