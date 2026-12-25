/** Purpose: Reviews a data-only cURL command or saves the explicitly edited import into Explorer. */

import { parseCurl } from "@/lib/imports/curl-source";
import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { idOf, nameOf, optionalId, savedDraft, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { createSavedRequest } from "@/services/endpoint.service";
import { workspaceNotFound } from "@/services/workspace-access";

export function POST(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, data) => {
    const project = idOf(data.projectId);
    if (!await tx.project.findFirst({ where: { id: project, workspaceId: access.id }, select: { id: true } })) throw workspaceNotFound();
    if (data.action === "preview" && typeof data.source === "string") return parseCurl(data.source);
    if (data.action === "save") return createSavedRequest(tx, access, project, optionalId(data.folderId), nameOf(data.name), savedDraft(data.draft));
    throw new WorkspaceInputError("Choose a valid cURL import action.");
  });
}
