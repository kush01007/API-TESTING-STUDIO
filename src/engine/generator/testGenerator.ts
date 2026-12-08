/**
 * Purpose: Coordinates rule-based generation of positive and negative test cases from endpoint contracts.
 */

import type { HttpRequest } from "../types/request.types";
import type { TestCase } from "../types/test.types";
import { authCases, type AuthTestRules } from "./authTests";
import { boundaryTests } from "./boundaryTests";
import { emptyValueTest } from "./emptyValueTests";
import type { FieldRules } from "./generator.types";
import { invalidFormatTest } from "./invalidFormatTests";
import { invalidTypeTest } from "./invalidTypeTests";
import { missingFieldTest } from "./missingFieldTests";
import { permissionCases } from "./permissionTests";
import { generatePositiveTest } from "./positiveTests";

export type { FieldRules } from "./generator.types";
export type { AuthTestRules } from "./authTests";

export function generateTests(
  request: HttpRequest,
  validStatus: number,
  fieldRules: Readonly<Record<string, FieldRules>>,
  authRules?: AuthTestRules,
): TestCase[] {
  const positive = generatePositiveTest(request, validStatus);
  if (request.auth) positive.name = "Valid credentials";
  const tests = [positive];
  if (authRules) tests.push(...authCases(request, authRules), ...permissionCases(request, authRules.insufficient));
  const { body, ...requestConfig } = request;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return tests;

  for (const [field, rules] of Object.entries(fieldRules)) {
    if (!Object.hasOwn(body, field)) continue;
    const value = body[field];
    const variations = [
      missingFieldTest(rules.requiredStatus),
      emptyValueTest(value, rules.emptyStatus),
      invalidTypeTest(value, rules.type),
      invalidFormatTest(value, rules.format),
      ...boundaryTests(value, rules),
    ];

    for (const variation of variations) {
      if (!variation) continue;

      const variantBody = structuredClone(body);
      if (variation.action === "omit") {
        delete variantBody[field];
      } else {
        variantBody[field] = structuredClone(variation.value);
      }

      tests.push({
        id: `generated-${tests.length}`,
        name: `${variation.label}: ${field}`,
        request: { ...structuredClone(requestConfig), body: variantBody },
        assertions: [{ type: "status", expected: variation.expectedStatus }],
      });
    }
  }

  return tests;
}
