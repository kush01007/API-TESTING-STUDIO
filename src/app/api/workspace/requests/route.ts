/** Purpose: Opens, saves, duplicates, and deletes request definitions without executing them. */

import { idOf, nameOf, object, optionalId, savedDraft, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { createSavedRequest, deleteSavedRequest, duplicateSavedRequest, getSavedRequest, restoreSavedRequests, updateSavedRequest } from "@/services/endpoint.service";

export async function GET(request: Request) {
  return workspaceResourceResponse(request, async (tx, access) => {
    const params = new URL(request.url).searchParams;
    if (params.get("lookup") === "tabs") {
      const ids = params.getAll("requestId");
      if (!ids.length || ids.length > 50) throw new WorkspaceInputError("Choose up to 50 saved tabs.");
      return { requests: await restoreSavedRequests(tx, access.id, idOf(params.get("projectId")), [...new Set(ids.map(idOf))]) };
    }
    const folder = params.get("lookup") === "project" ? undefined : optionalId(params.get("collectionId"));
    return getSavedRequest(tx, access.id, idOf(params.get("projectId")), folder, idOf(params.get("requestId")));
  });
}

export async function POST(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId, collectionId, sourceId, name, draft }) => {
    const project = idOf(projectId);
    const collection = optionalId(collectionId);
    if (sourceId !== undefined) return duplicateSavedRequest(tx, access, project, collection, idOf(sourceId));
    return createSavedRequest(tx, access, project, collection, nameOf(name), draft === undefined ? undefined : savedDraft(draft));
  }, 201);
}

export async function PATCH(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId, collectionId, requestId, name, draft, revision }) => {
    if (typeof revision !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(revision)) {
      throw new WorkspaceInputError("Provide a valid saved request revision.");
    }
    if (name === undefined && draft === undefined) throw new WorkspaceInputError("Provide a request name or configuration to update.");
    return updateSavedRequest(tx, access, idOf(projectId), optionalId(collectionId), idOf(requestId),
      { name: name === undefined ? undefined : nameOf(name), draft: draft == null ? draft : object(draft) }, revision);
  });
}

export async function DELETE(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId, collectionId, requestId }) => {
    return deleteSavedRequest(tx, access, idOf(projectId), optionalId(collectionId), idOf(requestId));
  });
}
