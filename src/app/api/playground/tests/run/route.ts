/**
 * Purpose: Runs authorized test cases through the shared hosted transport.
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
import { executionHistoryScope, isHistoricalReplay } from "@/services/execution-history";
import { historicalSuite } from "@/services/history-replay";
import { hostedExecution } from "@/lib/security/outbound-transport";
import { externalConfiguration } from "@/lib/security/outbound-config";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request, MAX_TEST_CONFIG_BYTES);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const { data, bindings, secretValues } = input.value;
  if (!isObject(data)) return playgroundJson({ message: "The execution configuration must be a JSON object." }, 400);

  try { return await withExecution(request, input.value, async (signal, permit) => {
  const saved = data.saved ? await savedExecution(request, input.value, data.saved, "suites") : undefined;
  const scope = await executionHistoryScope(request, input.value, saved?.ref);
  const definition = saved?.definition;
  const stored = definition && "generation" in definition ? definition : undefined;
  const config = stored ? stored.generation : data.config;
  const manual = stored?.cases ?? (isHistoricalReplay(request) && Array.isArray(data.cases) ? data.cases as TestCase[] : []);
  const generated = config || !manual.length ? preparePlaygroundTests(config, bindings, !!input.value.local) : { ok: true as const, value: [] as TestCase[] };
  if (!generated.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(generated.message) }, generated.status);
  const all = [...generated.value, ...manual];

  const { testId } = data;
  const tests = testId === undefined ? all : all.filter((test) => test.id === testId);
  const caseLimit = externalConfiguration()?.limits.CASES ?? 25;
  if (tests.length === 0 || all.length > caseLimit) return playgroundJson({ message: `Choose cases from a suite containing at most ${caseLimit} tests.` }, 400);

  const replay = scope ? historicalSuite(config, testId, manual.filter((item) => tests.includes(item)), secretValues)
    : { reason: "This execution was not tracked." };
  // Check the selected definitions before the transport performs destination validation for each actual call.
  for (const test of tests) {
    const checked = manual.includes(test) ? resolvePlaygroundRequest(test.request, bindings, !!input.value.local) : validatePlaygroundRequest(test.request, !!input.value.local);
    if (!checked.ok) return playgroundJson({ message: playgroundRedactor([], secretValues).text(checked.message) }, checked.status);
    test.request = checked.value;
  }

  const requests = tests.map((test) => test.request);
  const execution = hostedExecution(input.value, scope?.projectId, permit);
  if (testId !== undefined) {
    const result = await runTest(tests[0], signal, execution);
    const redact = playgroundRedactor(requests, secretValues, result.response ? [result.response] : []);
    const safe = publicTestResult(result, redact);
    if (scope) {
      try {
        const summary = { total: 1, passed: Number(safe.status === "PASS"), failed: Number(safe.status === "FAIL"),
          errors: Number(safe.status === "ERROR"), cancelled: Number(safe.status === "CANCELLED"), skipped: Number(safe.status === "SKIPPED"), durationMs: safe.durationMs };
        return playgroundJson({ result: safe, runId: await recordAutomationRun(scope, { results: [safe], summary }, tests, replay, requests.map(redact.preview), true) });
      } catch { return playgroundJson({ result: safe, historyError: "The case completed, but history could not be saved." }); }
    }
    return playgroundJson({ result: safe });
  }
  const suite = await runSuite(tests, signal, execution);
  const redact = playgroundRedactor(requests, secretValues, suite.results.flatMap((result) => result.response ? [result.response] : []));
  const result = { ...suite, results: suite.results.map((result) => publicTestResult(result, redact)) };
  if (scope) {
    try { return playgroundJson({ ...result, runId: await recordAutomationRun(scope, result, tests, replay, requests.map(redact.preview)) }); }
    catch { return playgroundJson({ ...result, historyError: "The suite completed, but history could not be saved." }); }
  }
  return playgroundJson(result);
  }); } catch (error) {
    if (error instanceof Response) return error;
    return playgroundJson({ message: error instanceof WorkspaceInputError ? error.message : "Could not load or execute the saved suite." }, error instanceof WorkspaceInputError ? 400 : 503);
  }
}
