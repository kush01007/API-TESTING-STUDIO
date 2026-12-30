/** Purpose: Executes encrypted CLI job snapshots using the shared Workbench engine and transport. */

import "server-only";
import type { CiJob, Prisma } from "@/generated/prisma/client";
import { runSuite } from "@/engine/runner/suiteRunner";
import { runWorkflow } from "@/engine/chaining/workflowRunner";
import { executeRequest } from "@/engine/executor/requestExecutor";
import { evaluateAssertions } from "@/engine/assertions/assertionEngine";
import { detectRegression } from "@/engine/regression/regressionDetector";
import type { HttpResponse } from "@/engine/types/response.types";
import type { TestCase } from "@/engine/types/test.types";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { VariableBindings } from "@/engine/chaining/variableResolver";
import { buildRequestDraft, newRequestDraft, RequestDraftError } from "@/features/playground/request-draft";
import { preparePlaygroundTests } from "@/features/playground/playground-test-server";
import { publicAssertion, publicTestResult } from "@/features/playground/playground-test-result";
import { publicWorkflowResult, validateWorkflow } from "@/features/playground/playground-workflow-server";
import { resolvePlaygroundRequest, validatePlaygroundRequest } from "@/features/playground/playground-server";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { executionFingerprint } from "@/features/playground/regression-receipt";
import { environmentHeader, environmentRevisionHeader } from "@/features/workspace/environment-data";
import { editorValues, savedRequestContent, type SavedRequest } from "@/features/workspace/workspace-data";
import { workspaceDb } from "@/lib/db";
import { decryptEnvironmentSecret, type EncryptedSecret } from "@/lib/security/environment-secrets";
import { externalTransport } from "@/lib/security/outbound-transport";
import { localExecution } from "./local-transport";
import { authorizedDevice } from "./local-agents";
import type { LocalScope } from "@/engine/local/protocol";
import { reserveSharedExecution } from "@/lib/security/outbound-store";
import { workspacePermitted } from "@/lib/security/outbound-config";
import { scopedEnvironmentBindings } from "./environment.service";
import { recordAutomationRun } from "./automation-runs";
import { checkedRegressionOptions } from "./regression-history";
import { historyStatus, writeExecutionHistory, type RunScope } from "./execution-history";
import { historicalRegression, historicalRequest, historicalSuite, historicalWorkflow } from "./history-replay";
import { checkCiCredential } from "./ci-credentials";
import { ciRuntime, type JobInput } from "./ci-jobs";
import { checkedScheduleInput, scheduledJob } from "./schedule-queue";
import { classifyCheck } from "./monitor-health";
import type { WorkspaceTransaction } from "./workspace-access";

const replay = { reason: "Submit a fresh CLI run to use the current saved configuration and runtime overrides." };
export class CiRunError extends Error {}
const invalidRequest = (message: string, fallback: string) => new CiRunError(/\b(?:file|upload|attachment)\b/i.test(message)
  ? "This request needs a local file attachment. Use a saved request that can run without a local upload." : fallback);

export async function executeCiJob(job: CiJob, cancel: AbortSignal, progress: (value: number) => void) {
  const config = ciRuntime();
  if (!config || !workspacePermitted(config, job.workspaceId)) throw new CiRunError("Hosted execution is unavailable.");
  const db = workspaceDb();
  let principal: { userId: string; sessionId: string; sealingId: string; workspaceOwned: boolean };
  if (scheduledJob(job.source)) {
    const occurrence = await db.scheduleRun.findUnique({ where: { id: job.id } });
    const schedule = occurrence && await db.testSchedule.findFirst({ where: { id: occurrence.scheduleId, workspaceId: job.workspaceId,
      projectId: job.projectId, revision: occurrence.scheduleRevision } });
    if (!schedule || schedule.paused && occurrence.trigger !== "manual") throw new CiRunError("The schedule was paused, deleted or changed before execution.");
    await checkedScheduleInput(db, schedule);
    principal = { userId: schedule.actorId, sessionId: job.id, sealingId: schedule.id, workspaceOwned: false };
  } else {
    if (!job.credentialId) throw new CiRunError("The execution credential is missing.");
    const credential = await db.ciCredential.findUniqueOrThrow({ where: { id: job.credentialId } });
    await checkCiCredential(db, credential, true);
    principal = { userId: credential.ownerId ?? job.workspaceId, sessionId: credential.id, sealingId: credential.id, workspaceOwned: credential.ownerId === null };
  }
  const actor: { userId: string; workspaceId: string; executionSessionId: string; local?: LocalScope } = { userId: principal.userId, workspaceId: job.workspaceId, executionSessionId: principal.sessionId };
  const input = JSON.parse(decryptEnvironmentSecret(job.input as EncryptedSecret, job.id, principal.sealingId)) as JobInput;
  let bindings: VariableBindings | undefined;
  const privateValues: JsonValue[] = [];
  if (input.environment) {
    const env = await scopedEnvironmentBindings(db, job.workspaceId, { projectId: job.projectId,
      environmentId: input.environment.id, revision: input.environment.revision }, "execute");
    privateValues.push(...env.secretValues);
    const values = new Map(env.bindings.values);
    for (const [name, value] of Object.entries(input.overrides)) {
      if (!values.has(name) || env.bindings.secrets?.has(name) || env.bindings.disabled?.has(name) ||
          typeof values.get(name) !== typeof value) throw new CiRunError("Runtime overrides must match enabled, non-secret environment variables and their types.");
      values.set(name, value);
      privateValues.push(value);
    }
    bindings = { ...env.bindings, values, privateValues: new Set(privateValues.filter((value): value is string => typeof value === "string")) };
  }
  cancel.throwIfAborted();
  if (input.localDeviceId) {
    if (principal.workspaceOwned || input.monitor) throw new CiRunError("Local execution requires a personal runner.");
    actor.local = { userId: actor.userId, workspaceId: job.workspaceId, projectId: job.projectId, deviceId: input.localDeviceId,
      source: job.source, kind: input.kind === "requests" ? "request" : input.kind, sessionId: job.id, executionId: job.id };
    const device = await authorizedDevice(db, actor.local).catch(() => { throw new CiRunError("Local Agent unavailable or outside its approved scope."); });
    actor.local.deviceName = device.name;
    bindings = { values: new Map(), ...bindings, local: true };
  }
  const lease = await reserveSharedExecution(actor, job.id, config);
  try {
    const signal = AbortSignal.any([cancel, lease.signal, AbortSignal.timeout(config.limits.RUN_MS)]);
    signal.throwIfAborted();
    if (!lease.permit) throw new CiRunError("A shared execution lease is required.");
    let admitted = false, certificateExpiresAt: Date | undefined;
    const send = actor.local ? localExecution(actor.local).transport : externalTransport(config, actor, undefined, undefined, { projectId: job.projectId, permit: lease.permit }, input.monitor && {
      dispatched: () => { admitted = true; }, certificate: (expiresAt) => { certificateExpiresAt ??= expiresAt; },
    });
    let completed = 0;
    const transport: typeof send = async (request) => {
      try { return await send(request); }
      finally { progress(++completed); }
    };
    const inspection = { transport, maxTimeoutMs: actor.local ? 30_000 : config.limits.REQUEST_MS };
    const scope: RunScope = { actor, projectId: job.projectId, startedAt: job.startedAt ?? job.createdAt,
      requestId: input.requestId ?? undefined,
      environment: input.environment && { ...input.environment, updatedAt: new Date(input.environment.revision) },
      ...(input.kind === "requests" ? { requestName: input.name, requestRevision: input.revision } :
        { owner: { projectId: job.projectId, kind: input.kind, id: input.definitionId, revision: input.revision, name: input.name } }),
      ci: { id: job.id, source: job.source, metadata: job.metadata as Prisma.InputJsonValue, workspaceOwned: principal.workspaceOwned, contracts: input.contracts } };
    const rest = { definitionRevision: input.revision, environmentRevision: input.environment?.revision };
    if (input.kind === "requests") {
      const template = input.definition as HttpRequest;
      const resolved = resolvePlaygroundRequest(template, bindings, !!actor.local);
      if (!resolved.ok) throw invalidRequest(resolved.message, "The saved request could not resolve a runnable configuration.");
      const runnable = input.monitor ? { ...resolved.value, timeoutMs: input.monitor.timeoutMs } : resolved.value;
      const raw = await executeRequest(runnable, signal, inspection);
      const redact = playgroundRedactor([resolved.value], privateValues, raw.kind === "response" ? [raw] : []);
      const response = raw.kind === "response" ? redact.response(raw) : { ...raw, message: redact.text(raw.message) };
      const evaluation = input.monitor && raw.kind === "response" ? evaluateAssertions(raw, input.monitor.assertions) : undefined;
      const sample = input.monitor && classifyCheck(raw, { ...input.monitor, admitted, certificateExpiresAt,
        assertionsPassed: evaluation?.passed ?? true });
      const status = sample ? sample.outcome === "FAIL" ? "FAIL" : sample.outcome === "CANCELLED" ? "CANCELLED" :
        sample.outcome === "UNKNOWN" ? "ERROR" : "PASS" : historyStatus(response);
      const result = { ...rest, response, ...(sample && { monitor: sample, assertionResults: evaluation?.results.map((assertion) => publicAssertion(assertion, redact)) }) };
      return { status, result, sample, history: (tx: WorkspaceTransaction) => writeExecutionHistory(scope, {
        kind: "REQUEST", status, durationMs: response.durationMs, configuration: runnable, request: redact.preview(runnable),
        response: response.kind === "response" ? response : undefined, evidence: result,
        replay: historicalRequest("request", template, resolved.value, privateValues),
      }, tx) };
    }
    if (input.kind === "workflows") {
      const parsed = validateWorkflow(input.definition);
      if (!parsed.ok || parsed.value.steps.length > config.limits.STEPS) throw new CiRunError("The saved workflow is incomplete or exceeds the step limit.");
      const result = await runWorkflow(parsed.value, (step) => validatePlaygroundRequest(step, !!actor.local), bindings, signal, inspection);
      const safe = publicWorkflowResult(parsed.value, result, privateValues);
      return { status: safe.status, result: { ...rest, ...safe },
        history: (tx: WorkspaceTransaction) => recordAutomationRun(scope, safe, parsed.value,
          Object.keys(input.overrides).length ? replay : historicalWorkflow(input.definition, privateValues), undefined, false, tx) };
    }
    if (input.kind === "suites") {
      const definition = input.definition as { generation?: unknown; cases: TestCase[] };
      const generated = definition.generation ? preparePlaygroundTests(definition.generation, bindings, !!actor.local) : { ok: true as const, value: [] };
      if (!generated.ok) throw invalidRequest(generated.message, "The saved test generation rules could not resolve a runnable request.");
      const tests = [...generated.value, ...definition.cases].filter(({ id }) => !input.caseId || input.caseId === id);
      if (!tests.length || tests.length > config.limits.CASES) throw new CiRunError("No matching saved test cases, or the case limit was exceeded.");
      const runnable = tests.map((test) => {
        const resolved = resolvePlaygroundRequest(test.request, bindings, !!actor.local);
        if (!resolved.ok) throw invalidRequest(resolved.message, "A saved case request is incomplete or violates the execution policy.");
        return { ...test, request: resolved.value };
      });
      const suite = await runSuite(runnable, signal, inspection);
      const requests = runnable.map(({ request }) => request);
      const redact = playgroundRedactor(requests, privateValues, suite.results.flatMap(({ response }) => response ? [response] : []));
      const safe = { ...suite, results: suite.results.map((result) => publicTestResult(result, redact)) };
      const status = safe.summary.cancelled ? "CANCELLED" : safe.summary.errors ? "ERROR" : safe.summary.failed ? "FAIL" : "PASS";
      return { status, result: { ...rest, ...safe }, history: (tx: WorkspaceTransaction) =>
        recordAutomationRun(scope, safe, runnable, Object.keys(input.overrides).length ? replay :
          historicalSuite(definition.generation, input.caseId, definition.cases, privateValues), requests.map(redact.preview), Boolean(input.caseId), tx) };
    }
    const baseline = input.definition as { request: SavedRequest; snapshot: HttpResponse; options: unknown; fingerprint: string };
    const saved = savedRequestContent(baseline.request);
    if (!saved) throw new CiRunError("Complete the saved request before running its baseline.");
    const draft = { ...newRequestDraft(), ...editorValues(saved) };
    let template;
    try { template = buildRequestDraft(draft); }
    catch (error) {
      if (error instanceof RequestDraftError) throw new CiRunError(error.message);
      throw error;
    }
    const resolved = resolvePlaygroundRequest(template, bindings, !!actor.local);
    if (!resolved.ok) throw invalidRequest(resolved.message, "The baseline request is incomplete or violates the execution policy.");
    const context = new Request("https://studio.invalid", { headers: { ...(actor.local && { 'x-studio-device': actor.local.deviceId }), ...(input.environment ? {
      [environmentHeader]: input.environment.id, [environmentRevisionHeader]: input.environment.revision,
    } : {}) } });
    if (executionFingerprint(context, resolved.value) !== baseline.fingerprint) {
      throw new CiRunError("The request or environment differs from the saved baseline. Restore its configuration or capture a new baseline.");
    }
    const options = checkedRegressionOptions(baseline.options);
    const raw = await executeRequest(resolved.value, signal, inspection);
    const redact = playgroundRedactor([resolved.value], privateValues, raw.kind === "response" ? [raw] : []);
    const response = raw.kind === "response" ? redact.response(raw) : { ...raw, message: redact.text(raw.message) };
    const comparison = response.kind === "response" ? detectRegression(baseline.snapshot, response, options) : undefined;
    const status = comparison ? comparison.status === "REGRESSION" ? "FAIL" : "PASS" : historyStatus(response);
    const result = { ...rest, response, result: comparison };
    return { status, result, history: (tx: WorkspaceTransaction) => writeExecutionHistory(scope, {
      kind: "REGRESSION", status, durationMs: response.durationMs, configuration: resolved.value,
      replay: Object.keys(input.overrides).length ? replay : historicalRegression(template, baseline.snapshot, options, privateValues),
      request: redact.preview(resolved.value), response: response.kind === "response" ? response : undefined,
      evidence: { ...result, baseline: redact.response(baseline.snapshot) }, regressionDetected: comparison?.status === "REGRESSION",
    }, tx) };
  } finally { await lease.release?.(); }
}
