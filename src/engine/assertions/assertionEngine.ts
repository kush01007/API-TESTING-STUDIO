/**
 * Purpose: Evaluates configured assertions against actual API responses to determine test results.
 */

import type { AssertionDefinition, AssertionEvaluation, AssertionResult } from "../types/assertion.types";
import type { HttpResponse } from "../types/response.types";
import { assertBody } from "./bodyAssertion";
import { assertRequiredField } from "./requiredFieldAssertion";
import { assertResponseTime } from "./responseTimeAssertion";
import { assertSchema } from "./schemaAssertion";
import { assertStatus } from "./statusAssertion";
import { assertType } from "./typeAssertion";

export function evaluateAssertions(
  response: HttpResponse,
  assertions: readonly AssertionDefinition[],
): AssertionEvaluation {
  const results = assertions.map((assertion): AssertionResult => {
    const structured = assertion.type === "schema" || assertion.type === "required-field" ||
      (assertion.type === "body" || assertion.type === "type") && Boolean(assertion.path?.length);
    if ((response.capture?.binary || response.capture?.complete === false) && assertion.type !== "status" && assertion.type !== "response-time" ||
      (response.bodyFormat === "text" && structured)) {
      return { type: assertion.type, passed: false, expected: null, actual: undefined,
        message: structured && response.bodyFormat === "text" && !response.capture?.binary && response.capture?.complete !== false
          ? "This assertion needs a JSON response. Only whole-body and type checks are available for text."
          : "Body assertions require a complete text or JSON response." };
    }
    switch (assertion.type) {
      case "status":
        return { type: "status", ...assertStatus(assertion.expected, response.statusCode) };
      case "body":
        return assertBody(response.body, assertion.expected, assertion.path);
      case "type":
        return assertType(response.body, assertion.expected, assertion.path);
      case "required-field":
        return assertRequiredField(response.body, assertion.path);
      case "schema":
        return assertSchema(response.body, assertion.schema);
      case "response-time":
        return assertResponseTime(response.durationMs, assertion.maxMs);
    }
  });

  return { passed: results.every((result) => result.passed), results };
}
