/** Purpose: Opens, saves, duplicates, and deletes request definitions without executing them. */

import { idOf, nameOf, optionalId, savedDraft, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { createSavedRequest, deleteSavedRequest, duplicateSavedRequest, getSavedRequest, updateSavedRequest } from "@/services/endpoint.service";

export async function GET(request: Request) {
  return workspaceResourceResponse(request, async (tx, access) => {
    const params = new URL(request.url).searchParams;
    return getSavedRequest(tx, access.id, idOf(params.get("projectId")), optionalId(params.get("collectionId")), idOf(params.get("requestId")));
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
    if (revision !== undefined && (typeof revision !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(revision))) {
      throw new WorkspaceInputError("Provide a valid saved request revision.");
    }
    return updateSavedRequest(tx, access, idOf(projectId), optionalId(collectionId), idOf(requestId), nameOf(name),
      draft === undefined ? undefined : savedDraft(draft), revision);
  });
}

export async function DELETE(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId, collectionId, requestId }) => {
    return deleteSavedRequest(tx, access, idOf(projectId), optionalId(collectionId), idOf(requestId));
  });
}
