/**
 * Purpose: Runs one regenerated sandbox test or the full verified playground suite.
 */

import { runSuite } from "@/engine/runner/suiteRunner";
import { runTest } from "@/engine/runner/testRunner";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { isObject, playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest, validatePlaygroundRequest } from "@/features/playground/playground-server";
import { MAX_TEST_CONFIG_BYTES } from "@/features/playground/playground-test-config";
import { preparePlaygroundTests } from "@/features/playground/playground-test-server";
import { publicTestResult } from "@/features/playground/playground-test-result";
import { withExecution } from "@/features/playground/execution-control";
import { recordAutomationRun, savedExecution } from "@/services/automation-runs";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import type { TestCase } from "@/engine/types/test.types";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_TEST_CONFIG_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { data, bindings, secretValues } = input.value;
  if (!isObject(data)) return playgroundJson({ message: "The execution configuration must be a JSON object." }, 400);

  try {
  const saved = data.saved ? await savedExecution(request, input.value, data.saved, "suites") : undefined;
  const definition = saved?.definition;
  const stored = definition && "generation" in definition ? definition : undefined;
  const config = stored ? stored.generation : data.config;
  const generated = config || !stored ? preparePlaygroundTests(config, bindings) : { ok: true as const, value: [] as TestCase[] };
  if (!generated.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(generated.message) }, generated.status);
  const all = [...generated.value, ...(stored?.cases ?? [])];

  const { testId } = data;
  const tests = testId === undefined ? all : all.filter((test) => test.id === testId);
  if (tests.length === 0 || all.length > 25) return playgroundJson({ message: "Choose cases from a suite containing at most 25 tests." }, 400);

  // Check the entire selected set before either runner can send a request. The executor never follows redirects.
  for (const test of tests) {
    const checked = stored?.cases?.includes(test) ? resolvePlaygroundRequest(test.request, bindings) : validatePlaygroundRequest(test.request);
    if (!checked.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(checked.message) }, checked.status);
    test.request = checked.value;
  }

  const requests = tests.map((test) => test.request);
  if (testId !== undefined) {
    const result = await withExecution(request, input.value.userId, (signal) => runTest(tests[0], signal));
    const redact = playgroundRedactor(requests, secretValues, result.response ? [result.response] : []);
    const safe = publicTestResult(result, redact);
    if (saved) {
      try {
        const summary = { total: 1, passed: Number(safe.status === "PASS"), failed: Number(safe.status === "FAIL"),
          errors: Number(safe.status === "ERROR"), cancelled: Number(safe.status === "CANCELLED"), skipped: Number(safe.status === "SKIPPED"), durationMs: safe.durationMs };
        return playgroundJson({ result: safe, runId: await recordAutomationRun(request, input.value, saved.ref, { results: [safe], summary }, requests.map(redact.preview)) });
      } catch { return playgroundJson({ result: safe, historyError: "The case completed, but history could not be saved." }); }
    }
    return playgroundJson({ result: safe });
  }
  const suite = await withExecution(request, input.value.userId, (signal) => runSuite(tests, signal));
  const redact = playgroundRedactor(requests, secretValues, suite.results.flatMap((result) => result.response ? [result.response] : []));
  const result = { ...suite, results: suite.results.map((result) => publicTestResult(result, redact)) };
  if (saved) {
    try { return playgroundJson({ ...result, runId: await recordAutomationRun(request, input.value, saved.ref, result, requests.map(redact.preview)) }); }
    catch { return playgroundJson({ ...result, historyError: "The suite completed, but history could not be saved." }); }
  }
  return playgroundJson(result);
  } catch (error) {
    if (error instanceof Response) return error;
    return playgroundJson({ message: error instanceof WorkspaceInputError ? error.message : "Could not load or execute the saved suite." }, error instanceof WorkspaceInputError ? 400 : 503);
  }
}
