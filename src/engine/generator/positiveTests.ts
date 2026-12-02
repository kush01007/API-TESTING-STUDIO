/**
 * Purpose: Generates valid-input test cases from configured endpoint request definitions.
 */

import type { HttpRequest } from "../types/request.types";
import type { TestCase } from "../types/test.types";

export function generatePositiveTest(request: HttpRequest, expectedStatus: number): TestCase {
  return {
    id: "valid-request",
    name: "Valid request",
    request: structuredClone(request),
    assertions: [{ type: "status", expected: expectedStatus }],
  };
}
