/** Purpose: Redacts response assertion results before returning them to the workspace. */

import type { AssertionResult } from "@/engine/types/assertion.types";
import type { JsonValue } from "@/engine/types/request.types";
import type { TestResult } from "@/engine/types/result.types";
import { isSensitiveName, type playgroundRedactor } from "./playground-output-redaction";

type Redactor = ReturnType<typeof playgroundRedactor>;

export function publicAssertion(result: AssertionResult, redact: Redactor): AssertionResult {
  function safeValue(value: JsonValue): JsonValue {
    for (const part of result.path ?? []) {
      if (typeof part !== "string") continue;
      if (isSensitiveName(part)) return "[redacted]";
      // The existing redactor also recognizes custom API-key names.
      const entry = redact.body({ [part]: value });
      if (entry && typeof entry === "object" && Object.values(entry)[0] === "[redacted]") return "[redacted]";
    }
    return redact.body(value);
  }

  return { ...result, message: redact.text(result.message),
    expected: result.type === "body" ? safeValue(result.expected) : result.expected,
    actual: result.type === "body" && result.actual !== undefined ? safeValue(result.actual) : result.actual,
    path: result.path?.map((part) => typeof part === "string" ? redact.text(part) : part),
    errors: result.errors?.map(redact.text),
  };
}

export function publicTestResult(result: TestResult, redact: Redactor): TestResult {
  const name = result.name && redact.text(result.name);
  const assertionResults = result.assertionResults.map((assertion) => publicAssertion(assertion, redact));
  if (result.status === "CANCELLED" || result.status === "SKIPPED") return { ...result, name, assertionResults };
  if (result.status === "ERROR") {
    return { ...result, name, assertionResults, response: result.response && redact.response(result.response),
      error: { ...result.error, messages: result.error.messages.map(redact.text) } };
  }
  return { ...result, name, assertionResults, response: redact.response(result.response) };
}
