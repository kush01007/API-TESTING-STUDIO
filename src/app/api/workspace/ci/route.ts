/** Purpose: Exposes the automation catalog and queued jobs to the scoped Workbench. */

import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { idOf, optionalId } from "@/features/workspace/workspace-data";
import { discoverCi } from "@/services/ci-jobs";
import { getAutomation } from "@/services/automation.service";
import { workspaceNotFound } from "@/services/workspace-access";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return workspaceResourceResponse(request, async (tx, access) => {
    const projectId = optionalId(params.get("project"));
    if (params.has("catalog") && projectId) return discoverCi({ workspaceId: access.id, projectId });
    if (params.has("suite") && projectId) {
      const found = await getAutomation(tx, access.id, projectId, "suites", idOf(params.get("suite")), false);
      return "cases" in found.definition ? [...(found.definition.generated ?? []), ...(found.definition.cases ?? [])].map(({ id, name }) => ({ id, name })) : [];
    }
    const jobs = await tx.ciJob.findMany({ where: { workspaceId: access.id, projectId: projectId ?? undefined, historyId: null,
      OR: [{ state: { in: ["QUEUED", "RUNNING"] } }, { finishedAt: { gt: new Date(Date.now() - 3600_000) } }] },
      orderBy: { createdAt: "desc" }, take: 20,
      select: { id: true, state: true, source: true, progress: true, createdAt: true, cancelRequested: true } });
    return { jobs };
  });
}

export function POST(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, input) => {
    const where = { id: idOf(input.id), workspaceId: access.id };
    await tx.ciJob.updateMany({ where: { ...where, state: "QUEUED" }, data: { state: "CANCELLED", cancelRequested: true, input: {}, finishedAt: new Date() } });
    await tx.ciJob.updateMany({ where: { ...where, state: "RUNNING" }, data: { cancelRequested: true } });
    if (!await tx.ciJob.findFirst({ where, select: { id: true } })) throw workspaceNotFound();
    return { accepted: true };
  });
}
