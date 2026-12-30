/** Purpose: Persists bounded server-redacted evidence in the shared run and result tables. */

import "server-only";
import { createHmac } from "node:crypto";
import type { HttpRequest } from "@/engine/types/request.types";
import { effectiveOutcome, retainChecks, validateRun } from "./contract-execution";
import type { RequestExecutionResult, HttpResponse } from "@/engine/types/response.types";
import type { AssertionResult } from "@/engine/types/assertion.types";
import type { Prisma, HttpMethod } from "@/generated/prisma/client";
import { environmentHeader, environmentRevisionHeader, projectHeader } from "@/features/workspace/environment-data";
import { executionHeader, historyProjectHeader, historyRequestHeader, historyKinds, type HistoryKind, type HistoryOutcome } from "@/features/workspace/history-data";
import { optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { storedJson } from "./automation.service";
import { inWorkspace, workspaceNotFound } from "./workspace-access";
import type { WorkspaceTransaction } from "./workspace-access";

import type { LocalScope } from "@/engine/local/protocol";

export type RunActor = { local?: LocalScope; userId: string; workspaceId?: string; resolvedEnvironmentRevision?: string };
export type RunOwner = { projectId: string; id?: string; requestId?: string | null; revision?: string; name?: string; kind: "suites" | "workflows" | "baselines" };
export type ReplayPlan = { type: "request" | "assert" | "suite" | "workflow" | "regression"; body: unknown };
export type Replay = { plan: ReplayPlan } | { reason: string };
export type RunScope = {
  actor: RunActor & { workspaceId: string }; projectId: string; requestId?: string;
  requestName?: string; requestRevision?: string; environment?: { id: string; name: string; updatedAt: Date };
  executionKey?: string; startedAt: Date; owner?: RunOwner; parentRunId?: string;
  ci?: { source: string; metadata?: Prisma.InputJsonValue; id: string; workspaceOwned: boolean; contracts?: boolean };
};
type RunCase = {
  position: number; name: string | null; status: HistoryOutcome; durationMs: number;
  response?: HttpResponse | null; assertions: AssertionResult[]; details: unknown;
};
export type RunEvidence = {
  kind: HistoryKind; status: HistoryOutcome; durationMs: number; configuration?: unknown;
  request?: HttpRequest; response?: HttpResponse; evidence?: unknown;
  cases?: RunCase[]; replay?: Replay; regressionDetected?: boolean; label?: string;
};

const maxRunEvidence = 512 * 1024;
const maxReplayBytes = 32 * 1024;
const replaySources = new WeakMap<Request, { id: string; owner?: RunOwner }>();

export function setReplaySource(request: Request, id: string, owner?: RunOwner) {
  replaySources.set(request, { id, owner });
}

export function isHistoricalReplay(request: Request) {
  return replaySources.has(request);
}

export async function executionHistoryScope(request: Request, actor: RunActor, selectedOwner?: RunOwner): Promise<RunScope | undefined> {
  const replay = replaySources.get(request);
  const owner = selectedOwner ?? replay?.owner;
  const selected = optionalId(request.headers.get(historyProjectHeader));
  const projectId = owner?.projectId ?? selected;
  if (actor.local && actor.local.projectId !== projectId) throw workspaceNotFound();
  if (!projectId) return;
  if (!actor.workspaceId || (selected && selected !== projectId) ||
      (request.headers.has(environmentHeader) && request.headers.get(projectHeader) !== projectId)) throw workspaceNotFound();
  const workspaceId = actor.workspaceId;
  const requestId = owner?.requestId ?? optionalId(request.headers.get(historyRequestHeader)) ?? undefined;
  const environmentId = optionalId(request.headers.get(environmentHeader));
  const executionKey = optionalId(request.headers.get(executionHeader)) ?? undefined;
  return inWorkspace(workspaceId, actor.userId, "edit", async (tx) => {
    if (!await tx.project.findUnique({ where: { id: projectId, workspaceId }, select: { id: true } })) throw workspaceNotFound();
    if (executionKey && await tx.testRun.findUnique({ where: { actorId_executionKey: { actorId: actor.userId, executionKey } }, select: { id: true } })) {
      throw jsonResponse({ message: "This execution has already been recorded. Refresh History to see the result." }, 409);
    }
    const saved = requestId && await tx.savedRequest.findUnique({ where: { id: requestId, projectId }, select: { name: true, updatedAt: true } });
    if (requestId && !saved) throw workspaceNotFound();
    const environment = environmentId ? await tx.environment.findUnique({ where: { id: environmentId, projectId }, select: { id: true, name: true, updatedAt: true } }) : null;
    if (environmentId && !environment) throw workspaceNotFound();
    const requestedRevision = actor.resolvedEnvironmentRevision ?? request.headers.get(environmentRevisionHeader);
    if (environment && requestedRevision && requestedRevision !== environment.updatedAt.toISOString()) {
      throw jsonResponse({ message: "The environment changed. Reload it before executing." }, 409);
    }
    return { actor: { ...actor, workspaceId }, projectId, requestId, requestName: saved ? saved.name : undefined, requestRevision: saved ? saved.updatedAt.toISOString() : undefined,
      environment: environment ?? undefined, executionKey, startedAt: new Date(), owner, parentRunId: replay?.id };
  }, false);
}

function label(value: string, fallback: string) {
  const clean = Array.from(value, (character) => character.charCodeAt(0) < 32 ? " " : character).join("").trim();
  return Array.from(clean).slice(0, 100).join("") || fallback;
}

export function historyStatus(result: RequestExecutionResult): HistoryOutcome {
  return result.kind === "cancelled" ? "CANCELLED" : result.kind !== "response" ? "ERROR"
    : result.statusCode >= 200 && result.statusCode < 300 ? "PASS" : "FAIL";
}

export async function writeExecutionHistory(scope: RunScope | undefined, run: RunEvidence, transaction?: WorkspaceTransaction) {
  if (!scope) return undefined;
  const { actor, projectId, owner, executionKey } = scope;
  const { workspaceId, userId } = actor;
  const finishedAt = new Date();
  const requests = run.cases ?? [];
  const tests = requests.flatMap(({ assertions }) => assertions);
  let remaining = maxRunEvidence;
  function evidence(value: unknown) {
    const text = JSON.stringify(value);
    const size = text ? Buffer.byteLength(text) : 0;
    if (size > remaining || size > 320 * 1024) return { omitted: true };
    remaining -= size;
    return text ? JSON.parse(text) as Prisma.InputJsonValue : undefined;
  }
  const digestKey = process.env.STUDIO_ENVIRONMENT_KEY || process.env.DATABASE_URL;
  const config = digestKey && run.configuration !== undefined
    ? createHmac("sha256", digestKey).update(JSON.stringify(run.configuration)).digest("hex") : undefined;
  const local = actor.local;
  const privateRun = local && !local.retain;
  const safeReplay = !local && run.replay && "plan" in run.replay ? run.replay.plan : undefined;
  const replay = safeReplay && Buffer.byteLength(JSON.stringify(safeReplay)) <= maxReplayBytes ? storedJson(safeReplay, maxReplayBytes) : undefined;
  const replayUnavailable = local ? "Run again from the editor with the original Local Agent. Historical replay is disabled for local data." : replay ? undefined : run.replay && "reason" in run.replay ? run.replay.reason
    : safeReplay ? "The historical inputs exceed the replay limit." : "No reusable configuration was captured for this execution.";
  const runEvidence = privateRun ? { omitted: true, privateLocal: true, reason: "Local response synchronization was off. Only execution metadata and contract verdicts are available." } : evidence(run.evidence);
  const write = async (tx: WorkspaceTransaction) => {
    if (executionKey) {
      const existing = await tx.testRun.findUnique({ where: { actorId_executionKey: { actorId: userId, executionKey } }, select: { id: true, projectId: true } });
      if (existing) {
        if (existing.projectId !== projectId) throw new WorkspaceInputError("Use a new identifier for this execution.");
        return existing.id;
      }
    }
    if (!await tx.project.findUnique({ where: { id: projectId, workspaceId }, select: { id: true } })) throw workspaceNotFound();
    const [request, environment, suite, workflow, baseline] = await Promise.all([
      scope.requestId ? tx.savedRequest.findUnique({ where: { id: scope.requestId, projectId }, select: { id: true } }) : null,
      scope.environment ? tx.environment.findUnique({ where: { id: scope.environment.id, projectId }, select: { id: true } }) : null,
      owner?.id && owner.kind === "suites" ? tx.testSuite.findUnique({ where: { id: owner.id, projectId }, select: { id: true } }) : null,
      owner?.id && owner.kind === "workflows" ? tx.workflow.findUnique({ where: { id: owner.id, projectId }, select: { id: true } }) : null,
      owner?.id && owner.kind === "baselines" ? tx.regressionBaseline.findUnique({ where: { id: owner.id, request: { projectId } }, select: { id: true } }) : null,
    ]);
    const checks = await validateRun(tx, workspaceId, projectId, request?.id, run, scope.ci?.source, scope.ci?.contracts);
    const target = privateRun ? undefined : run.request?.url;
    const subject = run.label ?? owner?.name ?? scope.requestName ?? target ?? historyKinds[run.kind];
    const row = await tx.testRun.create({ data: {
      projectId, actorId: scope.ci?.workspaceOwned ? null : userId, executionKey, requestId: request?.id, environmentId: environment?.id,
      ...(scope.ci && { id: scope.ci.id, source: scope.ci.source, ciMetadata: scope.ci.metadata }),
      ...(local && { source: scope.ci?.source ?? "LOCAL", localDeviceId: local.deviceId, localDeviceName: local.deviceName }),
      suiteId: suite?.id, workflowId: workflow?.id, baselineId: baseline?.id,
      definitionRevision: owner?.revision ?? scope.requestRevision, configurationDigest: config, parentRunId: scope.parentRunId,
      name: label(subject, historyKinds[run.kind]), environmentName: scope.environment?.name,
      environmentRevision: scope.environment?.updatedAt.toISOString(),
      kind: run.kind, status: effectiveOutcome(run.status, checks, scope.ci?.source) as HistoryOutcome, startedAt: scope.startedAt, finishedAt, durationMs: run.durationMs,
      method: run.request?.method as HttpMethod | undefined, target: target?.slice(0, 4096), httpStatus: run.response?.statusCode,
      responseDurationMs: run.response?.durationMs, caseCount: run.kind === "SUITE" || run.kind === "CASE" ? requests.length : 0,
      assertionCount: tests.length, assertionsPassed: tests.filter(({ passed }) => passed).length,
      regressionDetected: run.regressionDetected, evidence: runEvidence, replay, replayUnavailable,
      results: { create: requests.map(({ position, name, status, durationMs, response, details }) => ({
        position, name: label(name ?? "", "Case " + (position + 1)),
        status: effectiveOutcome(status, checks.filter((item) => item.position === position), scope.ci?.source) as HistoryOutcome, durationMs,
        httpStatus: response?.statusCode, responseDurationMs: response?.durationMs, details: privateRun ? { omitted: true, privateLocal: true } : evidence(details) ?? { omitted: true },
      })) },
    }, select: { id: true } });
    await retainChecks(tx, workspaceId, projectId, row.id, privateRun ? checks.map((check) => ({ ...check, issues: [] })) : checks, scope.ci?.source);
    return row.id;
  };
  return transaction ? write(transaction) : inWorkspace(workspaceId, userId, "edit", write);
}
