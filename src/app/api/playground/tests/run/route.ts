/**
 * Purpose: Runs one regenerated sandbox test or the full verified playground suite.
 */

import { runSuite } from "@/engine/runner/suiteRunner";
import { runTest } from "@/engine/runner/testRunner";
import { isObject, playgroundJson, readPlaygroundJson, validatePlaygroundRequest } from "@/features/playground/playground-server";
import { MAX_TEST_CONFIG_BYTES } from "@/features/playground/playground-test-config";
import { preparePlaygroundTests } from "@/features/playground/playground-test-server";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundJson(request, MAX_TEST_CONFIG_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  if (!isObject(input.value)) return playgroundJson({ message: "The execution configuration must be a JSON object." }, 400);

  // Regenerate from rules rather than accepting client-supplied requests or assertions for execution.
  const generated = preparePlaygroundTests(input.value.config);
  if (!generated.ok) return playgroundJson({ message: generated.message }, generated.status);

  const { testId } = input.value;
  const tests = testId === undefined ? generated.value : generated.value.filter((test) => test.id === testId);
  if (tests.length === 0) return playgroundJson({ message: "Select an ID from the generated test cases." }, 400);

  // Check the entire selected set before either runner can send a request. The executor never follows redirects.
  for (const test of tests) {
    const checked = validatePlaygroundRequest(test.request);
    if (!checked.ok) return playgroundJson({ message: checked.message }, checked.status);
    test.request = checked.value;
  }

  if (testId !== undefined) return playgroundJson({ result: await runTest(tests[0]) });
  return playgroundJson(await runSuite(tests));
}
