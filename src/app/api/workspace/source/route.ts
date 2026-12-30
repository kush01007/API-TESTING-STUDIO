/** Purpose: Bounds source analysis and rechecks workspace and project access before native imports. */

import { workspaceResponse } from "@/features/workspace/workspace-route";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf, object, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse, readJson } from "@/lib/http";
import { archiveLimit, readArchive } from "@/lib/imports/source-archive";
import { inWorkspace, workspaceNotFound } from "@/services/workspace-access";
import { analyzeSource, compareSource, recordSourceChanges, saveSource, sourceCatalog } from "@/services/source-discovery";

const active = new Set<string>();
export function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const workspace = idOf(request.headers.get(workspaceHeader));
    if (active.has(user.id) || active.size >= 4) return jsonResponse({ message: "Analysis is busy. Try again shortly." }, 429);
    active.add(user.id);
    try {
      const input = await readJson(request, 3 * 1024 * 1024);
      if (!input.ok) return jsonResponse({ message: input.message }, input.status);
      const data = object(input.value), projectId = idOf(data.projectId);
      const authorize = () => inWorkspace(workspace, user.id, "edit", async (tx) => {
        if (!await tx.project.findFirst({ where: { id: projectId, workspaceId: workspace }, select: { id: true } })) throw workspaceNotFound();
      }, false);
      await authorize();
      if (request.signal.aborted) return jsonResponse({ message: "Analysis cancelled." }, 499);
      if (data.action === "archive") {
        if (typeof data.archive !== "string" || data.archive.length > Math.ceil(archiveLimit / 3) * 4) throw new WorkspaceInputError("Choose a ZIP up to 2 MiB.");
        return { files: readArchive(Buffer.from(data.archive, "base64")) };
      }
      if (data.action !== "analyze" && data.action !== "save" && data.action !== "record") throw new WorkspaceInputError("Select a source operation.");
      const scan = analyzeSource(data);
      return inWorkspace(workspace, user.id, "edit", async (tx, access) => {
        if (request.signal.aborted) throw jsonResponse({ message: "Analysis cancelled." }, 499);
        if (data.action === "save") return saveSource(tx, access, projectId, data, scan);
        if (data.action === "record") return recordSourceChanges(tx, access, projectId, scan, data.changes);
        const { requests, previous, sources } = await sourceCatalog(tx, access, projectId, scan.source);
        return { ...scan, changes: compareSource(scan.endpoints, previous), sources,
          existing: requests.map(({ name, method, url }) => ({ name, method, url })) };
      }, data.action !== "analyze");
    } finally { active.delete(user.id); }
  });
}
