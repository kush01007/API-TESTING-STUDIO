/** Purpose: Classifies observed failures and compares only like-for-like execution samples. */

import type { AssertionResult } from "../types/assertion.types";
import type { RequestExecutionResult } from "../types/response.types";

export type FailureEvidence = {
  contract?: string;
  kind: string; http: number | null; assertions?: AssertionResult[]; execution?: RequestExecutionResult;
  error?: { kind?: string; messages?: string[] }; message?: string; regression?: boolean;
  differences?: { path: string; category: string; previous?: unknown; current?: unknown }[];
};
export type Diagnosis = {
  category: string; observation: string; possibleCause?: string; next: string;
  expected?: unknown; actual?: unknown; path?: string; assertion?: string; intermittentEligible: boolean;
};

export function diagnose(input: FailureEvidence): Diagnosis {
  const { http, execution, error, differences } = input;
  const failure = execution && "failure" in execution ? execution.failure : undefined;
  const detail = [input.message, error?.messages?.join(" "), execution && "message" in execution && execution.message].join(" ");
  const rule = input.assertions?.find((item) => item.passed === false);
  const change = differences?.[0];
  const comparison = rule ? { expected: rule.expected, actual: rule.actual, path: rule.path?.join("."), assertion: rule.type }
    : change ? { expected: change.previous, actual: change.current, path: change.path, assertion: change.category }
    : { actual: http ?? undefined };
  function finding(category: string, observation: string, next: string, possibleCause?: string, intermittentEligible = false): Diagnosis {
    return { category, observation, next, possibleCause, intermittentEligible, ...comparison };
  }
  if (http === 429) return finding("Rate limited", "The target returned HTTP 429.", "Check Retry-After and the target quota before retrying.", "The caller may have exceeded a target limit.");
  if (http === 401 || http === 403) return finding("Access denied", "The target returned HTTP " + http + ".", "Check the selected environment, credential expiry and permissions.", "Credentials may be missing, expired or insufficient.");
  if (http !== null && http >= 500) return finding("Server error", "The target returned HTTP " + http + ".", "Compare the last success and inspect the target logs for this time.", "The target or an upstream service may have failed.", true);
  if (input.regression || change) return finding("Regression mismatch", "The response differed from the saved baseline.", "Review the changed fields and comparison settings before updating the baseline.", "The contract or returned data may have changed.", true);
  if (input.contract && !rule) return finding("Contract violation", "The captured evidence differs from the contract for " + input.contract + ".", "Review the contract findings and compare the approved version with the current API.");
  if (rule?.type === "status") return finding("Status mismatch", "The response status differed from the expected status.", "Check the route, input and expected status for this scenario.", "The target may have handled the input differently.", true);
  if (rule && (execution?.kind === "response" && execution.bodyFormat === "text" && ["type", "schema", "required-field"].includes(rule.type)
    || /invalid json|unexpected format|not (?:valid )?json|parse (?:the )?response/i.test(rule.message))) {
    return finding("Response format", "The response did not satisfy the expected format.", "Check Content-Type, response completeness and the expected schema.", "The target may have returned a text or error page.", true);
  }
  if (rule) return finding("Assertion mismatch", "A response assertion failed.", "Compare the captured value with the rule and the last passing response.", "The response or the expected value may have changed.", true);
  if (failure === "rate-limit") return finding("Studio limit", "Studio declined the execution at a rate limit.", "Wait for the quota window to reset before retrying.");
  if (failure && ["blocked-destination", "unavailable", "request-limit", "response-limit"].includes(failure)) {
    return finding("Execution unavailable", "Studio could not complete this execution.", "Check the execution policy, service availability and size limits.");
  }
  if (execution?.kind === "timeout" || error?.kind === "timeout" || /timed? out|timeout/i.test(detail)) {
    return finding("Timeout", "The execution exceeded its time limit.", "Check the configured timeout and compare response times.", "The network or target may have been slow.");
  }
  const transport = failure ?? detail;
  if (/dns|enotfound|name resolution/i.test(transport)) return finding("DNS failure", "Name resolution failed.", "Check the hostname and DNS availability.");
  if (/tls|certificate|ssl/i.test(transport)) return finding("TLS failure", "The secure connection failed.", "Check the hostname, certificate chain and expiry.");
  if (/connection|connect|socket|econn/i.test(transport)) return finding("Connection failure", "The connection failed.", "Check target availability and network access.");
  if (input.kind === "WORKFLOW" && /extract|dependency|prior step|previous step|missing|path/i.test(detail)) {
    return finding("Workflow dependency", "A workflow step could not use a required output.", "Inspect the preceding response and extraction path.");
  }
  if (/variable|unresolved|environment (?:value|binding)/i.test(detail)) return finding("Variable resolution", "A variable could not be resolved.", "Check enabled values, spelling and the selected environment.");
  if (execution?.kind === "invalid-request" || error?.kind === "invalid-test" || failure === "invalid-url" || http === 400 || http === 422) {
    return finding("Request validation", http ? "The target rejected the request with HTTP " + http + "." : "Request or test validation failed.",
      "Review required fields, types and URL parameters.", http ? "The payload may differ from the expected schema." : undefined);
  }
  if (error?.kind === "unexpected-error" || /infrastructure|studio|internal error/i.test(detail)) {
    return finding("Execution error", "An execution error was recorded.", "Check Studio availability and retry when the service is ready.");
  }
  return finding("Unknown cause", http ? "The run failed with HTTP " + http + "." : "The retained record indicates failure.",
    "Inspect the retained evidence and compare a successful run.");
}

export type Sample = {
  id: string; date: string; scope: string; condition: string | null; name: string; endpoint: string; environment: string | null;
  source: string; position: number | null; status: string; http: number | null; diagnosis?: Diagnosis;
};

export const minimumSamples = 6;
export function intermittent(samples: Sample[]) {
  const comparable = samples.filter((item) => item.http !== null &&
    (item.status === "PASS" || item.status === "FAIL" && item.diagnosis?.intermittentEligible));
  if (comparable.length < minimumSamples) return false;
  const changes = comparable.filter((item, i) => i > 0 && item.status !== comparable[i - 1].status).length;
  return changes >= 3 && comparable.filter((item) => item.status === "FAIL").length >= 2 &&
    comparable.filter((item) => item.status === "PASS").length >= 2;
}

// Inputs are newest first. Keep the case, revision, environment, source and configuration together.
export function failureGroups(samples: Sample[]) {
  const sequences = new Map<string, Sample[]>();
  const groups = new Map<string, Sample[]>();
  for (const sample of samples) {
    if (sample.condition && (sample.status === "PASS" || sample.status === "FAIL" || sample.status === "ERROR")) {
      const list = sequences.get(sample.condition) ?? [];
      list.push(sample);
      sequences.set(sample.condition, list);
    }
    if (!sample.diagnosis || !["FAIL", "ERROR"].includes(sample.status)) continue;
    const { category, path, assertion, expected } = sample.diagnosis;
    const signature = JSON.stringify([sample.condition ?? [sample.scope, sample.id], category, path, assertion,
      typeof expected === "number" ? expected : null, sample.http]);
    const list = groups.get(signature) ?? [];
    list.push(sample);
    groups.set(signature, list);
  }
  return [...groups.values()].map((failures) => {
    const latest = failures[0];
    const sequence = latest.condition ? sequences.get(latest.condition) ?? [] : [];
    const prior = sequence.slice(sequence.indexOf(latest) + 1).find((item) => item.status === "PASS" && item.http !== null);
    return { latest, count: failures.length, first: failures.at(-1)!.date, prior, intermittent: intermittent(sequence),
      recent: sequence.slice(0, 10).map(({ id, date, status }) => ({ id, date, status })), failures: failures.map(({ id, date }) => ({ id, date })) };
  });
}
