/**
 * Purpose: Executes an individual test case and returns its structured execution result.
 */

import { evaluateAssertions } from "../assertions/assertionEngine";
import { executeRequest } from "../executor/requestExecutor";
import type { HttpResponse } from "../types/response.types";
import type { TestErrorKind, TestResult } from "../types/result.types";
import type { TestCase } from "../types/test.types";
import { validateTestDefinition } from "../validators/testDefinitionValidator";

export async function runTest(test: TestCase, signal?: AbortSignal, executionOptions?: Parameters<typeof executeRequest>[2]): Promise<TestResult> {
  const startTime = performance.now();
  const identity = {
    testId: typeof test?.id === "string" ? test.id : null,
    name: typeof test?.name === "string" ? test.name : null,
  };
  let response: HttpResponse | null = null;

  function errorResult(kind: TestErrorKind, messages: string[]): TestResult {
    return {
      ...identity,
      status: "ERROR",
      response,
      assertionResults: [],
      durationMs: performance.now() - startTime,
      error: { kind, messages },
    };
  }

  try {
    const errors = validateTestDefinition(test);
    if (errors.length > 0) return errorResult("invalid-test", errors);

    const execution = await executeRequest(test.request, signal, executionOptions);
    if (execution.kind === "cancelled") return { ...identity, status: "CANCELLED", response: null, assertionResults: [], durationMs: execution.durationMs };
    if (execution.kind !== "response") {
      const kind = execution.kind === "invalid-request" ? "invalid-test" : execution.kind;
      return errorResult(kind, [execution.message]);
    }

    response = execution;
    const evaluation = evaluateAssertions(response, test.assertions);

    return {
      ...identity,
      status: evaluation.passed ? "PASS" : "FAIL",
      response,
      assertionResults: evaluation.results,
      durationMs: performance.now() - startTime,
    };
  } catch {
    return errorResult("unexpected-error", ["The test could not be completed."]);
  }
}
