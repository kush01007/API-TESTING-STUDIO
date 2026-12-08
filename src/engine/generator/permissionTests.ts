/**
 * Purpose: Generates permission-related test cases using supplied roles, credentials and expectations.
 */

import type { HttpRequest } from "../types/request.types";
import type { TestCase } from "../types/test.types";
import type { CredentialCase } from "./authTests";

export function permissionCases(request: HttpRequest, rule?: CredentialCase): TestCase[] {
  if (!request.auth || !rule) return [];
  return [{
    id: "auth-insufficient", name: "Insufficient permissions",
    request: { ...structuredClone(request), auth: structuredClone(rule.credentials) },
    assertions: [{ type: "status", expected: rule.expectedStatus }],
  }];
}
