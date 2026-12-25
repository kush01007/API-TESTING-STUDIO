/** Purpose: Loads revision-checked saved definitions and adapts automation results to unified history. */

import "server-only";
import type { SuiteResult } from "@/engine/types/result.types";
import type { WorkflowResult } from "@/engine/types/workflow.types";
import type { HttpRequest } from "@/engine/types/request.types";
import { idOf, object } from "@/features/workspace/workspace-data";
import { environmentHeader, projectHeader } from "@/features/workspace/environment-data";
import { automationRunDefinition, type AutomationKind } from "./automation.service";
import { inWorkspace, workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";
import { writeExecutionHistory, type executionHistoryScope, type RunOwner, type RunActor, type Replay } from "./execution-history";

export async function savedExecution(request: Request, actor: RunActor, data: unknown, kind: AutomationKind) {
  const { id: itemId, projectId: project, revision } = object(data);
  const id = idOf(itemId);
  const projectId = idOf(project);
  if (!actor.workspaceId || (request.headers.has(environmentHeader) && request.headers.get(projectHeader) !== projectId)) throw workspaceNotFound();
  const workspaceId = actor.workspaceId;
  const saved = await inWorkspace(workspaceId, actor.userId, "edit",
    (tx) => automationRunDefinition(tx, workspaceId, projectId, kind, id, revision), false);
  const ref: RunOwner = { id, projectId, revision: saved.revision, name: saved.name, kind,
    requestId: "requestId" in saved.definition ? saved.definition.requestId : undefined };
  return { ref, definition: saved.definition };
}

export function recordAutomationRun(scope: Awaited<ReturnType<typeof executionHistoryScope>>, result: SuiteResult | WorkflowResult,
  configuration: unknown, replay: Replay, requests?: HttpRequest[], single = false, transaction?: WorkspaceTransaction) {
  const workflow = "steps" in result ? result : undefined;
  const suite = "results" in result ? result : undefined;
  const results = workflow?.steps ?? suite?.results ?? [];
  const status = workflow?.status ?? (suite?.summary.cancelled ? "CANCELLED"
    : suite?.summary.errors ? "ERROR" : suite?.summary.failed ? "FAIL"
    : suite?.summary.skipped === suite?.summary.total ? "SKIPPED" : "PASS");
  return writeExecutionHistory(scope, {
    kind: workflow ? "WORKFLOW" : single ? "CASE" : "SUITE", status,
    durationMs: workflow?.durationMs ?? suite?.summary.durationMs ?? 0, configuration, replay,
    request: requests?.[0] ?? workflow?.steps[0]?.request, label: single ? results[0]?.name ?? undefined : undefined,
    evidence: { summary: result.summary, ...(workflow && { status: workflow.status }) },
    cases: results.map((entry, position) => ({
      position, name: entry.name, status: entry.status, durationMs: entry.durationMs, response: entry.response,
      assertions: "assertionResults" in entry ? entry.assertionResults : entry.assertions,
      details: requests ? { ...entry, request: requests[position] } : entry,
    })),
  }, transaction);
}
