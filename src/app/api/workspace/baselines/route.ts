/** Purpose: Lists, reopens, saves, replaces and deletes scoped regression baselines. */

import { workspaceResourceResponse, workspaceResponse } from "@/features/workspace/workspace-route";
import { idOf, object, optionalId } from "@/features/workspace/workspace-data";
import { requireRevision } from "@/services/automation.service";
import { baselineScope, writeBaseline } from "@/services/regression-history";
import { workspaceHeader } from "@/features/workspace/team-data";
import { jsonResponse, readJson } from "@/lib/http";
import { inWorkspace } from "@/services/workspace-access";

export function GET(request: Request) {
  return workspaceResourceResponse(request, async (tx, access) => {
    const query = new URL(request.url).searchParams;
    const where = baselineScope(access.id, idOf(query.get("projectId")), idOf(query.get("requestId")));
    const id = optionalId(query.get("id"));
    const run = optionalId(query.get("runId"));
    if (id && run) return tx.testRun.findUniqueOrThrow({ where: { id: run, baselineId: id, baseline: where, project: { workspaceId: access.id } },
      select: { id: true, startedAt: true, status: true, definitionRevision: true, evidence: true } });
    if (!id) {
      const rows = await tx.regressionBaseline.findMany({ where, select: { id: true, name: true, updatedAt: true }, orderBy: { name: "asc" } });
      return { items: rows.map(({ updatedAt, ...row }) => ({ ...row, revision: updatedAt.toISOString() })) };
    }
    const row = await tx.regressionBaseline.findUniqueOrThrow({ where: { id, ...where }, include: { runs: {
      orderBy: { startedAt: "desc" }, take: 20, select: { id: true, startedAt: true, status: true, definitionRevision: true },
    } } });
    return { id, name: row.name, revision: row.updatedAt.toISOString(), definition: { response: row.snapshot, options: row.options }, history: row.runs };
  });
}

export function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const input = await readJson(request, 96 * 1024);
    if (!input.ok) throw jsonResponse({ message: input.message }, input.status);
    const data = object(input.value);
    return inWorkspace(idOf(request.headers.get(workspaceHeader) ?? user.id), user.id, "edit",
      (tx, access) => writeBaseline(tx, access, idOf(data.projectId), data));
  });
}

export function DELETE(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, data) => {
    const where = { id: idOf(data.id), ...baselineScope(access.id, idOf(data.projectId), idOf(data.requestId)) };
    requireRevision(data.revision, (await tx.regressionBaseline.findUniqueOrThrow({ where, select: { updatedAt: true } })).updatedAt);
    const { id } = await tx.regressionBaseline.delete({ where, select: { id: true } });
    return { id };
  });
}
