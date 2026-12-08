/**
 * Purpose: Validates playground chain definitions and removes sensitive values from their public results.
 */

import { extractVariable } from "@/engine/chaining/variableExtractor";
import { variableNames } from "@/engine/chaining/variableResolver";
import type { HttpRequest, JsonValue, RequestAuth } from "@/engine/types/request.types";
import { MAX_WORKFLOW_STEPS, MAX_WORKFLOW_TIMEOUT_MS, type WorkflowConfig, type WorkflowResult, type WorkflowStep } from "@/engine/types/workflow.types";
import { checkPlaygroundAssertions } from "./playground-assertion-server";
import { HTTP_METHODS, SANDBOX_ORIGIN } from "./playground-config";
import { isSensitiveName, playgroundRedactor } from "./playground-output-redaction";
import { invalid, isObject, type Validation } from "./playground-server";
import { publicAssertion } from "./playground-test-result";

function authTemplate(value: unknown): RequestAuth | undefined | false {
  if (value === undefined) return undefined;
  if (!isObject(value)) return false;
  if (value.type === "bearer" && typeof value.token === "string") return { type: "bearer", token: value.token };
  if (value.type === "basic" && typeof value.username === "string" && typeof value.password === "string") {
    return { type: "basic", username: value.username, password: value.password };
  }
  if (value.type === "api-key" && (value.location === "header" || value.location === "query") &&
      typeof value.name === "string" && typeof value.value === "string") {
    return { type: "api-key", location: value.location, name: value.name, value: value.value };
  }
  return false;
}

export function validateWorkflow(value: unknown): Validation<WorkflowConfig> {
  if (!isObject(value) || !Array.isArray(value.steps) || value.steps.length < 1 || value.steps.length > MAX_WORKFLOW_STEPS) {
    return invalid(`A chain needs 1 to ${MAX_WORKFLOW_STEPS} steps.`);
  }
  const { timeoutMs } = value;
  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_WORKFLOW_TIMEOUT_MS) {
    return invalid(`Chain timeout must be a whole number from 1 to ${MAX_WORKFLOW_TIMEOUT_MS} ms.`);
  }

  const steps: WorkflowStep[] = [];
  const ids = new Set<string>();
  for (const [i, step] of (value.steps as unknown[]).entries()) {
    const label = `Step ${i + 1}.`;
    if (!isObject(step) || typeof step.id !== "string" || !step.id.trim() || ids.has(step.id) ||
        typeof step.name !== "string" || !step.name.trim() || !isObject(step.request)) {
      return invalid(`${label} Use a unique ID and provide a request.`);
    }
    const { url, method, body, headers, timeoutMs, auth: suppliedAuth } = step.request;
    if (typeof url !== "string" || !url.trim() || typeof method !== "string" || !HTTP_METHODS.some((allowed) => allowed === method)) {
      return invalid(`${label} Provide a supported HTTP method and a URL template.`);
    }
    const auth = authTemplate(suppliedAuth);
    if (auth === false) return invalid(`${label} The Auth configuration is invalid.`);
    // The executor checks the actual URL after substitution. The placeholder is deliberately not parsed here.
    const assertions = checkPlaygroundAssertions(step.assertions, { ...step.request, url: SANDBOX_ORIGIN });
    if (!assertions.ok) {
      const safeHeaders = isObject(headers) ? Object.fromEntries(Object.entries(headers).filter((pair): pair is [string, string] => typeof pair[1] === "string")) : undefined;
      const redact = playgroundRedactor([{ url: SANDBOX_ORIGIN, method, auth, headers: safeHeaders }]);
      return invalid(`${label} ${redact.text(assertions.message)}`);
    }
    if (step.extract !== undefined && (!Array.isArray(step.extract) || step.extract.length > 10 || step.extract.some((rule: unknown) =>
      !isObject(rule) || typeof rule.name !== "string" || rule.name.length > 64 || typeof rule.path !== "string" ||
      rule.path.length > 256 || (rule.sensitive !== undefined && typeof rule.sensitive !== "boolean")))) {
      return invalid(`${label} Use at most 10 extraction rules with a name and response path.`);
    }
    const extract = (step.extract as WorkflowStep["extract"])?.map(({ name, path, sensitive }) => ({ name, path, sensitive }));
    ids.add(step.id);
    steps.push({ id: step.id, name: step.name, request: { url, method, auth, body: body as JsonValue | undefined,
      timeoutMs: timeoutMs as number | undefined, headers: headers as HttpRequest["headers"] },
    assertions: assertions.value, extract });
  }
  return { ok: true, value: { steps, timeoutMs } };
}

export function publicWorkflowResult(config: WorkflowConfig, result: WorkflowResult): WorkflowResult {
  const requests: HttpRequest[] = [];
  const sensitiveValues: JsonValue[] = [];
  const sensitiveVariables = new Set<string>();
  for (const step of config.steps) {
    // A variable used in any credential or header is treated as secret even when that step is skipped.
    for (const template of [...Object.values(step.request.auth ?? {}), ...Object.values(step.request.headers ?? {})]) {
      for (const name of variableNames(template)) sensitiveVariables.add(name);
    }
  }
  const isSensitive = (rule: NonNullable<WorkflowStep["extract"]>[number]) =>
    rule.sensitive || sensitiveVariables.has(rule.name) || isSensitiveName(rule.name) || isSensitiveName(rule.path);

  function collect(value: JsonValue) {
    if (value === null || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (isSensitiveName(key)) sensitiveValues.push(child);
      else collect(child);
    }
  }

  for (const [index, step] of result.steps.entries()) {
    if (step.request) {
      requests.push(step.request);
      if (step.request.body !== undefined) collect(step.request.body);
    }
    if (!step.response) continue;
    collect(step.response.body);
    for (const [key, value] of step.response.headers) if (isSensitiveName(key)) sensitiveValues.push(value);
    for (const rule of config.steps[index].extract ?? []) {
      if (!isSensitive(rule)) continue;
      // A failed assertion can stop extraction while still leaving a captured response to redact.
      try { sensitiveValues.push(extractVariable(step.response, rule).value); } catch { /* No matching value to redact. */ }
    }
  }

  const redact = playgroundRedactor(requests, sensitiveValues);
  return { ...result, steps: result.steps.map((step) => ({
    ...step,
    id: redact.text(step.id), name: redact.text(step.name), message: step.message && redact.text(step.message),
    request: step.request && redact.preview(step.request),
    response: step.response && redact.response(step.response),
    assertions: step.assertions.map((assertion) => publicAssertion(assertion, redact)),
    variables: step.variables.map((variable) => ({ ...variable, name: redact.text(variable.name), path: redact.text(variable.path),
      sensitive: Boolean(isSensitive(variable)), value: isSensitive(variable) ? "[redacted]" : redact.body(variable.value) })),
  })) };
}
