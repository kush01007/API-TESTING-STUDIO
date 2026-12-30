/** Purpose: Resolves authorized Assistant attachments and reduces execution and source evidence to bounded summaries. */

import "server-only";
import { assistantLabels, inlineKinds, maxAssistantAttachments, referenceKinds, type DisplayAttachment, type InlineKind, type ReferenceKind } from "@/ai/assistant-data";
import { assistantText } from "@/ai/chatbot";
import { boundedText, openApiEvidence, shape, sourceEvidence, targetEvidence } from "@/ai/context";
import { buildRequestDraft } from "@/features/playground/request-draft";
import { editorValues, idOf, object, savedRequestContent, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { getAutomation } from "./automation.service";
import { getSavedRequest } from "./endpoint.service";
import { contractOf } from "./coverage";
import { workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? object(value) : {};
const safeName = (value: unknown, fallback = "") => typeof value === "string" ? assistantText(value, 120) || fallback : fallback;
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const values = (value: unknown, limit: number) => Array.isArray(value) ? value.slice(0, limit) : [];
const runStates = ["PASS", "FAIL", "ERROR", "CANCELLED", "SKIPPED", "BASELINE", "REGRESSION", "NO_REGRESSION", "CHANGED", "MATCHED"];

function requestSummary(value: unknown) {
  try { return targetEvidence(value).evidence; }
  catch { return { configuration: "Incomplete or invalid request", fields: shape(value) }; }
}

function assertionSummary(value: unknown) {
  return values(value, 10).map((input) => {
    const row = record(input);
    return { type: safeName(row.type), path: values(row.path, 10).map((piece) => typeof piece === "number" ? finite(piece) : safeName(piece)),
      passed: typeof row.passed === "boolean" ? row.passed : undefined,
      expectedStatus: row.type === "status" ? finite(row.expected) : undefined, actualStatus: row.type === "status" ? finite(row.actual) : undefined,
      expectedShape: shape(row.expected), actualShape: shape(row.actual) };
  });
}

export function assistantRunEvidence(value: unknown) {
  const data = record(value);
  const result = record(data.result ?? data.execution ?? data);
  const response = record(result.response ?? data.response ?? result);
  const statusCode = finite(response.statusCode) ?? finite(data.httpStatus);
  const status = runStates.find((item) => item === data.status || item === result.status);
  return {
    status, statusCode: statusCode && statusCode >= 100 && statusCode <= 599 ? statusCode : undefined,
    outcome: ["response", "timeout", "network-error", "invalid-request", "cancelled"].find((item) => item === result.kind),
    failure: ["invalid-url", "blocked-destination", "unavailable", "dns-failure", "connection-failure", "tls-failure", "request-limit", "response-limit", "rate-limit"].find((item) => item === result.failure),
    durationMs: finite(data.durationMs) ?? finite(result.durationMs) ?? finite(response.durationMs),
    responseShape: shape(response.body),
    assertions: assertionSummary(data.assertionResults ?? result.assertionResults ?? result.assertions),
    differences: values(result.differences ?? data.differences, 16).map((entry) => {
      const row = record(entry);
      return { path: safeName(row.path), category: safeName(row.category), severity: safeName(row.severity),
        previous: shape(row.previous), current: shape(row.current) };
    }),
    steps: values(data.steps ?? result.steps ?? result.results, 10).map((entry) => {
      const row = record(entry);
      return { name: safeName(row.name ?? row.stepName), status: runStates.find((item) => item === row.status),
        assertions: assertionSummary(row.assertionResults ?? row.assertions), responseStatus: finite(record(row.response).statusCode) };
    }),
  };
}

async function resolveStored(tx: WorkspaceTransaction, workspaceId: string, projectId: string, kind: ReferenceKind, id: string, caseId?: string) {
  if (kind === "request") {
    const request = await getSavedRequest(tx, workspaceId, projectId, undefined, id);
    const draft = savedRequestContent(request);
    let evidence: unknown = { configuration: "Incomplete request" };
    if (draft) {
      try { evidence = requestSummary(buildRequestDraft(editorValues(draft))); }
      catch { evidence = { method: draft.method, bodyShape: shape(draft.config.body), configuration: "The saved draft could not be built" }; }
    }
    const row = await tx.savedRequest.findFirst({ where: { id, projectId, project: { workspaceId } }, select: { config: true } });
    const contract = contractOf(row?.config);
    const constraints = contract && { auth: contract.auth, expectedStatus: contract.success, invalidStatus: contract.invalid,
      fields: contract.fields?.slice(0, 12).map((field) => ({ name: safeName(field.name), type: field.type, required: field.required,
        min: field.min, max: field.max, email: field.email })) };
    return { name: request.name, revision: request.revision, evidence: constraints ? { request: evidence, constraints } : evidence };
  }
  if (kind === "suite" || kind === "workflow") {
    const item = await getAutomation(tx, workspaceId, projectId, kind === "suite" ? "suites" : "workflows", id, false);
    if (kind === "suite") {
      const definitions = "cases" in item.definition ? [...(item.definition.generated ?? []), ...(item.definition.cases ?? [])] : [];
      const selected = caseId ? definitions.filter((entry) => entry.id === caseId) : definitions.slice(0, 12);
      if (caseId && !selected.length) throw workspaceNotFound();
      return { name: item.name, revision: item.revision, evidence: { totalCases: definitions.length, selectedCase: caseId,
        cases: selected.map((entry) => ({ name: safeName(entry.name), request: requestSummary(entry.request), assertions: assertionSummary(entry.assertions) })) } };
    }
    const steps = "steps" in item.definition ? item.definition.steps ?? [] : [];
    return { name: item.name, revision: item.revision, evidence: { totalSteps: steps.length, steps: workflowSummary(steps) } };
  }
  if (kind === "baseline") {
    const baseline = await tx.regressionBaseline.findFirst({ where: { id, request: { projectId, project: { workspaceId } } },
      select: { name: true, updatedAt: true, snapshot: true, options: true } });
    if (!baseline) throw workspaceNotFound();
    const options = record(baseline.options);
    return { name: baseline.name, revision: baseline.updatedAt.toISOString(), evidence: { baseline: assistantRunEvidence(baseline.snapshot),
      compareValues: typeof options.compareValues === "boolean" ? options.compareValues : undefined,
      toleranceMs: finite(options.toleranceMs), tolerancePercent: finite(options.tolerancePercent),
      ignoredPaths: values(options.ignoredPaths, 16).map((path) => safeName(path)) } };
  }
  const position = caseId && /^position:\d{1,2}$/.test(caseId) ? Number(caseId.slice(9)) : undefined;
  if (caseId && position === undefined) throw new WorkspaceInputError("Choose an execution case from History.");
  const run = await tx.testRun.findFirst({ where: { id, projectId, project: { workspaceId } }, select: {
    name: true, kind: true, status: true, httpStatus: true, durationMs: true, startedAt: true, evidence: true,
    contractChecks: { where: { position, status: "Violation" }, take: 5, select: { issues: true, position: true } },
    results: { where: { position }, take: 10, orderBy: { position: "asc" }, select: { name: true, status: true, httpStatus: true, durationMs: true, details: true } },
  } });
  if (!run || position !== undefined && !run.results.length) throw workspaceNotFound();
  return { name: run.name ?? run.kind, revision: run.startedAt.toISOString(), evidence: {
    kind: run.kind, status: run.status, httpStatus: run.httpStatus, durationMs: run.durationMs,
    violations: run.contractChecks?.map(({ position, issues }) => ({ position, rules: values(issues, 8).map((issue) => safeName(record(issue).rule)) })),
    observations: position === undefined ? assistantRunEvidence(run.evidence) : undefined, cases: run.results.map((item) => ({
      name: safeName(item.name), status: item.status, httpStatus: item.httpStatus, durationMs: item.durationMs,
      observations: assistantRunEvidence(item.details),
    })),
  } };
}

function workflowSummary(steps: unknown) {
  return values(steps, 10).map((entry) => {
    const step = record(entry);
    return { name: safeName(step.name), request: requestSummary(step.request), assertions: assertionSummary(step.assertions),
      extracts: values(step.extract, 10).map((input) => {
        const rule = record(input);
        return { name: safeName(rule.name), path: safeName(rule.path) };
      }) };
  });
}

function inlineEvidence(kind: InlineKind, value: unknown) {
  if (kind === "draft") return requestSummary(value);
  if (kind === "source") return { excerpt: sourceEvidence(boundedText(value, 24_000)).slice(0, 8000) };
  if (kind === "openapi") return { operations: openApiEvidence(boundedText(value, 128 * 1024), "{{baseUrl}}").slice(0, 8).map(({ evidence }) => evidence) };
  if (kind === "workflow-draft") return { steps: workflowSummary(record(value).steps) };
  return assistantRunEvidence(value);
}

export async function resolveAssistantContext(tx: WorkspaceTransaction, workspaceId: string, projectId: string, attachments: unknown) {
  if (!Array.isArray(attachments) || attachments.length > maxAssistantAttachments) throw new WorkspaceInputError("Choose up to six context attachments.");
  const found: DisplayAttachment[] = [], context: { kind: DisplayAttachment["kind"]; name: string; evidence: unknown }[] = [];
  for (const raw of attachments) {
    const entry = object(raw);
    const ref = referenceKinds.find((item) => item === entry.kind);
    if (ref) {
      const id = idOf(entry.id), caseId = typeof entry.caseId === "string" && entry.caseId.length <= 120 ? entry.caseId : undefined;
      if (found.some((item) => item.kind === ref && item.id === id && item.caseId === caseId)) continue;
      const result = await resolveStored(tx, workspaceId, projectId, ref, id, caseId);
      const name = safeName(result.name, assistantLabels[ref]);
      found.push({ kind: ref, id, name, caseId, revision: result.revision });
      context.push({ kind: ref, name, evidence: result.evidence });
      continue;
    }
    const inline = inlineKinds.find((item) => item === entry.kind);
    if (!inline) throw new WorkspaceInputError("Choose a supported Assistant attachment.");
    const name = assistantLabels[inline];
    found.push({ kind: inline, name });
    context.push({ kind: inline, name, evidence: inlineEvidence(inline, entry.value) });
  }
  if (Buffer.byteLength(JSON.stringify(context)) > 25_000) throw new WorkspaceInputError("These attachments exceed the shared context limit. Remove some evidence.");
  return { found, context };
}

export async function assistantCatalog(tx: WorkspaceTransaction, projectId: string) {
  const list = { select: { id: true, name: true }, orderBy: { name: "asc" as const }, take: 100 };
  const [requests, suites, workflows, baselines, executions] = await Promise.all([
    tx.savedRequest.findMany({ ...list, where: { projectId } }), tx.testSuite.findMany({ ...list, where: { projectId } }),
    tx.workflow.findMany({ ...list, where: { projectId } }), tx.regressionBaseline.findMany({ ...list, where: { request: { projectId } } }),
    tx.testRun.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { startedAt: "desc" }, take: 30 }),
  ]);
  return { requests, suites, workflows, baselines, executions: executions.map(({ id, name, kind }) => ({ id, name: name ?? kind })) };
}

export async function assistantSuiteCases(tx: WorkspaceTransaction, workspaceId: string, projectId: string, id: string) {
  const { definition } = await getAutomation(tx, workspaceId, projectId, "suites", id, false);
  if (!("cases" in definition)) return [];
  return [...(definition.generated ?? []), ...(definition.cases ?? [])].slice(0, 100)
    .map(({ id, name }) => ({ id, name: safeName(name, "Test case") }));
}
