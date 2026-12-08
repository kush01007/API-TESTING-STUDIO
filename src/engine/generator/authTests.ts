/**
 * Purpose: Generates test cases for missing or invalid API authentication credentials.
 */

import { withoutRequestAuth } from "../executor/requestAuth";
import type { HttpRequest, RequestAuth } from "../types/request.types";
import type { TestCase } from "../types/test.types";

export interface CredentialCase {
  credentials: RequestAuth;
  expectedStatus: number;
}

export interface AuthTestRules {
  missingStatus?: number;
  invalid?: CredentialCase;
  expired?: CredentialCase;
  insufficient?: CredentialCase;
}

export function authCases(request: HttpRequest, rules: AuthTestRules): TestCase[] {
  if (!request.auth) return [];
  const tests: TestCase[] = [];
  if (rules.missingStatus !== undefined) {
    tests.push({
      id: "auth-missing", name: "Missing credentials", request: withoutRequestAuth(request),
      assertions: [{ type: "status", expected: rules.missingStatus }],
    });
  }
  for (const [variant, name] of [["invalid", "Invalid credentials"], ["expired", "Expired credentials"]] as const) {
    const rule = rules[variant];
    if (!rule) continue;
    tests.push({
      id: `auth-${variant}`, name, request: { ...structuredClone(request), auth: structuredClone(rule.credentials) },
      assertions: [{ type: "status", expected: rule.expectedStatus }],
    });
  }
  return tests;
}
