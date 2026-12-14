/**
 * Purpose: Defines engine-level TypeScript types for test execution and run results.
 */

import type { AssertionResult } from "./assertion.types";
import type { HttpResponse } from "./response.types";

export type TestErrorKind = "invalid-test" | "network-error" | "timeout" | "unexpected-error";

interface TestResultDetails {
  testId: string | null;
  name: string | null;
  assertionResults: AssertionResult[];
  durationMs: number;
}

export type TestResult = TestResultDetails & (
  | { status: "PASS" | "FAIL"; response: HttpResponse }
  | { status: "ERROR"; response: HttpResponse | null; error: { kind: TestErrorKind; messages: string[] } }
  | { status: "CANCELLED"; response: null }
  | { status: "SKIPPED"; response: null }
);

export interface SuiteResult {
  results: TestResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    errors: number;
    cancelled?: number;
    skipped?: number;
    durationMs: number;
  };
}
