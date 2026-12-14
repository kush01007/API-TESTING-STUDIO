/** Purpose: Provides the scoped CRUD endpoints for saved suites and workflows. */

import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { idOf, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { deleteAutomation, getAutomation, listAutomations, writeAutomation } from "@/services/automation.service";

type Context = { params: Promise<{ kind: string }> };
function kindOf(kind: string) {
  if (kind !== "suites" && kind !== "workflows") throw new WorkspaceInputError("Choose suites or workflows.");
  return kind;
}

export function GET(request: Request, { params }: Context) {
  return workspaceResourceResponse(request, async (tx, access) => {
    const query = new URL(request.url).searchParams;
    const kind = kindOf((await params).kind);
    const projectId = idOf(query.get("projectId"));
    const id = optionalId(query.get("id"));
    const run = optionalId(query.get("runId"));
    if (id && run) return tx.testRun.findUniqueOrThrow({ where: {
      id: run, projectId, project: { workspaceId: access.id }, ...(kind === "suites" ? { suiteId: id } : { workflowId: id }),
    }, select: { id: true, startedAt: true, status: true, definitionRevision: true, evidence: true,
      results: { orderBy: { position: "asc" }, select: { details: true } } } });
    return id ? getAutomation(tx, access.id, projectId, kind, id) : listAutomations(tx, access, projectId, kind);
  });
}

export function POST(request: Request, { params }: Context) {
  return workspaceResourceResponse(request, async (tx, access, data) => writeAutomation(tx, access, idOf(data.projectId), kindOf((await params).kind), data), 201);
}

export function DELETE(request: Request, { params }: Context) {
  return workspaceResourceResponse(request, async (tx, access, data) => deleteAutomation(tx, access, idOf(data.projectId), kindOf((await params).kind), idOf(data.id), data.revision));
}
