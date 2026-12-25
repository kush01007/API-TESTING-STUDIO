/** Purpose: Archives replayable authored templates without storing resolved credentials or uploads. */

import "server-only";
import type { JsonValue, HttpRequest } from "@/engine/types/request.types";
import type { HttpResponse } from "@/engine/types/response.types";
import type { TestCase } from "@/engine/types/test.types";
import type { RegressionOptions } from "@/engine/regression/resultComparator";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { isObject } from "@/features/playground/playground-server";
import { reusableAssertions, reusableAuth, reusableRequest, reusableWorkflow } from "./automation-definitions";
import type { Replay, ReplayPlan } from "./execution-history";

export function historicalRequest(type: "request" | "assert", input: unknown, resolved: HttpRequest, secrets: JsonValue[]): Replay {
  if (resolved.payload?.kind === "binary" || resolved.payload?.kind === "multipart" && resolved.payload.parts.some((part) => "file" in part)) {
    return { reason: "This run used a local file. Open the request and reselect the file before sending." };
  }
  return archive(type, secrets, () => {
    const before = type === "request" ? input : isObject(input) ? input.request : undefined;
    const request = reusableRequest(before);
    if (type === "request") return request;
    return { request, assertions: reusableAssertions(isObject(input) ? input.assertions : undefined, request) };
  });
}

export function historicalSuite(input: unknown, testId: unknown, manual: readonly TestCase[], secrets: JsonValue[]): Replay {
  return archive("suite", secrets, () => {
    const cases = manual.map((item) => {
      const request = reusableRequest(item.request);
      return { id: item.id, name: item.name, request, assertions: reusableAssertions(item.assertions, request) };
    });
    if (!isObject(input)) return { testId, cases };
    const request = reusableRequest(input.request);
    const fields = Array.isArray(input.fields) ? input.fields.filter(isObject).map((field) => {
      const { field: name, invalidStatus, required, nonEmpty, expectedType, email, min, max } = field;
      return { field: name, invalidStatus, required, nonEmpty, expectedType, email, min, max };
    }) : [];
    const rules = isObject(input.authRules) ? input.authRules : undefined;
    const authRules = rules && { missingStatus: rules.missingStatus, ...Object.fromEntries(
      ["invalid", "expired", "insufficient"].flatMap((variant) => {
        const rule = rules[variant];
        return isObject(rule) ? [[variant, { credentials: reusableAuth(rule.credentials), expectedStatus: rule.expectedStatus }]] : [];
      }),
    ) };
    return { testId, cases, config: { request, fields, authRules, successStatus: input.successStatus,
      sampleAssertions: reusableAssertions(input.sampleAssertions ?? [], request, true) } };
  });
}

export function historicalWorkflow(input: unknown, secrets: JsonValue[]): Replay {
  return archive("workflow", secrets, () => reusableWorkflow(input));
}

export function historicalRegression(request: unknown, snapshot: HttpResponse, options: RegressionOptions, secrets: JsonValue[]): Replay {
  return archive("regression", secrets, () => ({ request: reusableRequest(request), snapshot, options }));
}

function archive(type: ReplayPlan["type"], secrets: JsonValue[], build: () => unknown): Replay {
  try {
    const body = build();
    const authored = JSON.stringify(body);
    if (playgroundRedactor([], secrets).text(authored) === authored) return { plan: { type, body } };
  } catch { /* A configuration that needs input is still inspectable as redacted evidence. */ }
  return { reason: "This configuration needs credential references, a local file, or other input. Review the linked definition before running again." };
}
