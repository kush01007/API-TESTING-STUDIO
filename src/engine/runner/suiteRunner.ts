/**
 * Purpose: Executes a collection of test cases and combines their execution results.
 */

import type { SuiteResult, TestResult } from "../types/result.types";
import type { TestSuite } from "../types/test.types";
import { runTest } from "./testRunner";

export async function runSuite(tests: TestSuite): Promise<SuiteResult> {
  const startTime = performance.now();
  const results: TestResult[] = [];
  let passed = 0;
  let failed = 0;
  let errors = 0;

  for (const test of tests) {
    const result = await runTest(test);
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

  return { results, summary: { total: results.length, passed, failed, errors, durationMs: performance.now() - startTime } };
}
