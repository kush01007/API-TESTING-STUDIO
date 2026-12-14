/** Purpose: Loads scoped executable definitions and records only server-produced redacted run history. */

import "server-only";
import type { TestResult, SuiteResult } from "@/engine/types/result.types";
import type { WorkflowResult } from "@/engine/types/workflow.types";
import type { HttpRequest } from "@/engine/types/request.types";
import { idOf, nameOf, object, optionalId } from "@/features/workspace/workspace-data";
import { environmentHeader, projectHeader } from "@/features/workspace/environment-data";
import { jsonResponse } from "@/lib/http";
import { automationRunDefinition, storedJson, type AutomationKind } from "./automation.service";
import { inWorkspace, workspaceNotFound } from "./workspace-access";

type Actor = { workspaceId?: string; userId: string };
export type SavedExecution = { id: string; projectId: string; revision: string; kind: AutomationKind };

export async function savedExecution(request: Request, actor: Actor, data: unknown, kind: AutomationKind) {
  const { id: itemId, projectId: project, revision } = object(data);
  const id = idOf(itemId);
  const projectId = idOf(project);
  if (!actor.workspaceId || (request.headers.has(environmentHeader) && request.headers.get(projectHeader) !== projectId)) throw workspaceNotFound();
  const workspaceId = actor.workspaceId;
  const definition = await inWorkspace(workspaceId, actor.userId, "edit",
    (tx) => automationRunDefinition(tx, workspaceId, projectId, kind, id, revision), false);
  return { ref: { id, projectId, revision: revision as string, kind }, definition };
}

export async function recordAutomationRun(request: Request, actor: Actor, ref: SavedExecution, result: SuiteResult | WorkflowResult, requests?: HttpRequest[]) {
  if (!actor.workspaceId) throw workspaceNotFound();
  const workspaceId = actor.workspaceId;
  const workflow = "steps" in result ? result : null;
  const suite = "results" in result ? result : null;
  const results = workflow?.steps ?? suite!.results;
  const status = workflow?.status ?? (suite?.summary.cancelled || suite?.summary.skipped ? "CANCELLED"
    : suite?.summary.errors ? "ERROR" : suite?.summary.failed ? "FAIL" : "PASS");
  const durationMs = workflow?.durationMs ?? suite!.summary.durationMs;
  const binding = optionalId(request.headers.get(environmentHeader));
  return inWorkspace(workspaceId, actor.userId, "edit", async (tx) => {
    const where = { id: ref.id, projectId: ref.projectId, project: { workspaceId } };
    const row = ref.kind === "suites"
      ? await tx.testSuite.findUnique({ where, select: { id: true } })
      : await tx.workflow.findUnique({ where, select: { id: true } });
    if (!row) throw jsonResponse({ message: "The saved definition was removed during execution." }, 409);
    const environmentId = binding && await tx.environment.findUnique({ where: { id: binding, projectId: ref.projectId }, select: { id: true } });
    const finishedAt = new Date();
    const stored = await tx.testRun.create({ data: {
      projectId: ref.projectId,
      ...(ref.kind === "suites" ? { suiteId: ref.id } : { workflowId: ref.id }),
      environmentId: environmentId ? environmentId.id : null,
      definitionRevision: ref.revision,
      kind: ref.kind === "suites" ? "SUITE" : "WORKFLOW",
      status, durationMs, finishedAt, startedAt: new Date(finishedAt.getTime() - durationMs),
      evidence: storedJson({ summary: result.summary, ...(workflow && { status: workflow.status }) }),
      results: { create: results.map((entry, position) => ({
        position, status: entry.status, durationMs: entry.durationMs, httpStatus: entry.response?.statusCode,
        name: nameOf(entry.name?.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 100).trim() || `Case ${position + 1}`),
        details: storedJson(requests ? { ...entry as TestResult, request: requests[position] } : entry, 256 * 1024),
      })) },
    }, select: { id: true } });
    return stored.id;
  });
}
