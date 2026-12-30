/**
 * Purpose: Executes sequential API workflows and passes extracted variables between dependent steps.
 */

import { evaluateAssertions } from "../assertions/assertionEngine";
import { executeRequest, TransportError } from "../executor/requestExecutor";
import type { HttpRequest, JsonValue } from "../types/request.types";
import { MAX_WORKFLOW_STEPS, MAX_WORKFLOW_TIMEOUT_MS, type WorkflowConfig, type WorkflowResult, type WorkflowStepResult } from "../types/workflow.types";
import { extractVariable } from "./variableExtractor";
import { resolveRequest, variableNames, type VariableBindings } from "./variableResolver";

type RequestCheck = (request: HttpRequest) => { ok: true; value: HttpRequest } | { ok: false; message: string };

export async function runWorkflow(config: WorkflowConfig, checkRequest?: RequestCheck, environment?: VariableBindings, signal?: AbortSignal,
  executionOptions?: Parameters<typeof executeRequest>[2]): Promise<WorkflowResult> {
  const { steps, timeoutMs } = config;
  if (steps.length < 1 || steps.length > MAX_WORKFLOW_STEPS) throw new Error("A chain must contain 1 to 10 steps.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_WORKFLOW_TIMEOUT_MS) throw new Error("Invalid chain timeout.");

  const started = performance.now();
  const remaining = () => Math.floor(timeoutMs - (performance.now() - started));
  const variables = new Map<string, JsonValue>();
  const bindings = new Map(environment?.values);
  const disabled = new Set(environment?.disabled);
  const unconfigured = new Set(environment?.unconfigured);
  const secrets = new Set(environment?.secrets);
  const privateValues = new Set(environment?.privateValues);
  const results: WorkflowStepResult[] = [];
  let status: WorkflowResult["status"] = "PASS";
  let stopped = false;
  const unavailable = new Set<string>();

  for (const step of steps) {
    const result: WorkflowStepResult = { id: step.id, name: step.name, status: "SKIPPED", durationMs: 0, assertions: [], variables: [] };
    results.push(result);
    if (stopped || signal?.aborted) continue;
    const missing = variableNames(JSON.stringify(step.request)).find((name) => unavailable.has(name));
    if (missing) {
      result.message = `A previous step did not extract ${missing}.`;
      for (const rule of step.extract ?? []) if (!variables.has(rule.name)) unavailable.add(rule.name);
      continue;
    }

    const stepStart = performance.now();
    try {
      if (remaining() < 1) throw new Error("The chain reached its total timeout.");
      if (step.assertions.length === 0) throw new Error("The step needs an assertion.");
      const resolved = resolveRequest(step.request, bindings, { local: environment?.local, disabled, unconfigured, secrets, privateValues });
      const checked = checkRequest?.(resolved);
      if (checked && !checked.ok) throw new Error(checked.message);
      const request = checked?.value ?? resolved;
      result.request = request;
      const timeLeft = remaining();
      if (timeLeft < 1) throw new Error("The chain reached its total timeout.");

      const requestedTimeout = request.timeoutMs ?? 10_000;
      if (!Number.isInteger(requestedTimeout) || requestedTimeout < 1) throw new Error("Invalid step timeout.");
      const execution = await executeRequest({ ...request, timeoutMs: Math.min(requestedTimeout, timeLeft) }, signal, executionOptions);
      if (execution.kind === "cancelled") {
        result.status = status = "CANCELLED";
        result.message = execution.message;
        continue;
      }
      if (execution.kind !== "response") {
        throw new Error(execution.kind === "timeout" && timeLeft <= requestedTimeout ? "The chain reached its total timeout." : execution.message);
      }
      result.response = execution;
      if (remaining() < 1) throw new Error("The chain reached its total timeout.");
      const evaluation = evaluateAssertions(execution, step.assertions);
      result.assertions = evaluation.results;
      if (remaining() < 1) throw new Error("The chain reached its total timeout.");
      if (!evaluation.passed) {
        result.status = "FAIL";
        if (status === "PASS") status = "FAIL";
        result.message = "One or more assertions failed.";
        continue;
      }

      const extracted = (step.extract ?? []).map((rule) => extractVariable(execution, rule));
      const names = new Set<string>();
      for (const { name } of extracted) {
        if (variables.has(name) || names.has(name)) throw new Error(`Variable ${name} has already been extracted.`);
        names.add(name);
      }
      if (remaining() < 1) throw new Error("The chain reached its total timeout.");
      for (const { name, value, sensitive } of extracted) {
        variables.set(name, value);
        unavailable.delete(name);
        bindings.set(name, value);
        disabled.delete(name);
        unconfigured.delete(name);
        if (sensitive) {
          secrets.add(name);
          // Prevent a later extraction under another name from exposing the same scalar secret in a URL.
          if (value !== null && typeof value !== "object") privateValues.add(String(value));
        }
      }
      result.variables = extracted;
      result.status = "PASS";
    } catch (error) {
      result.status = status = "ERROR";
      result.message = error instanceof Error ? error.message : "The step could not be completed.";
    } finally {
      result.durationMs = performance.now() - stepStart;
      if (result.status !== "PASS") {
        for (const rule of step.extract ?? []) if (!variables.has(rule.name)) unavailable.add(rule.name);
        stopped = Boolean(signal?.aborted) || !step.continueOnFailure || remaining() < 1;
      }
    }
  }

  if (signal?.aborted) status = signal.reason instanceof TransportError ||
    (signal.reason instanceof DOMException && signal.reason.name === "TimeoutError") ? "ERROR" : "CANCELLED";
  return { status, durationMs: performance.now() - started, steps: results, summary: {
    total: results.length, passed: results.filter((step) => step.status === "PASS").length,
    failed: results.filter((step) => step.status === "FAIL").length, errors: results.filter((step) => step.status === "ERROR").length,
    skipped: results.filter((step) => step.status === "SKIPPED").length,
    ...(status === "CANCELLED" ? { cancelled: results.filter((step) => step.status === "CANCELLED").length } : {}),
  } };
}
