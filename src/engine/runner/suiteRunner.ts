/**
 * Purpose: Executes a collection of test cases and combines their execution results.
 */

import type { SuiteResult, TestResult } from "../types/result.types";
import type { TestSuite } from "../types/test.types";
import { runTest } from "./testRunner";

export async function runSuite(tests: TestSuite, signal?: AbortSignal): Promise<SuiteResult> {
  const startTime = performance.now();
  const results: TestResult[] = [];
  let passed = 0;
  let failed = 0;
  let errors = 0;

  for (const test of tests) {
    const result: TestResult = signal?.aborted
      ? { status: "SKIPPED", testId: test.id, name: test.name, response: null, assertionResults: [], durationMs: 0 }
      : await runTest(test, signal);
    results.push(result);

    switch (result.status) {
      case "PASS":
        passed++;
        break;
      case "FAIL":
        failed++;
        break;
      case "ERROR":
        errors++;
        break;
    }
  }

  const interrupted = signal?.aborted ? {
    cancelled: results.filter((result) => result.status === "CANCELLED").length,
    skipped: results.filter((result) => result.status === "SKIPPED").length,
  } : {};
  return { results, summary: { total: results.length, passed, failed, errors, ...interrupted, durationMs: performance.now() - startTime } };
}
