/**
 * Purpose: Defines engine-level TypeScript types for test cases and test suites.
 */

import type { AssertionDefinition } from "./assertion.types";
import type { HttpRequest } from "./request.types";

export interface TestCase {
  id: string;
  name: string;
  origin?: "ai";
  request: HttpRequest;
  assertions: readonly AssertionDefinition[];
}

export type TestSuite = readonly TestCase[];
