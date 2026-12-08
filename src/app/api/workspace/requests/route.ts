/** Purpose: Opens, saves, duplicates, and deletes request definitions without executing them. */

import { idOf, nameOf, savedDraft } from "@/features/workspace/workspace-data";
import { workspaceInput, workspaceResponse } from "@/features/workspace/workspace-route";
import { createSavedRequest, deleteSavedRequest, duplicateSavedRequest, getSavedRequest, updateSavedRequest } from "@/services/endpoint.service";

export async function GET(request: Request) {
  return workspaceResponse(request, async () => {
    const params = new URL(request.url).searchParams;
    return getSavedRequest(idOf(params.get("projectId")), idOf(params.get("collectionId")), idOf(params.get("requestId")));
  });
}

export async function POST(request: Request) {
  return workspaceResponse(request, async () => {
    const { projectId, collectionId, sourceId, name, draft } = await workspaceInput(request);
    const project = idOf(projectId);
    const collection = idOf(collectionId);
    if (sourceId !== undefined) return duplicateSavedRequest(project, collection, idOf(sourceId));
    return createSavedRequest(project, collection, nameOf(name), savedDraft(draft));
  }, 201);
}

export async function PATCH(request: Request) {
  return workspaceResponse(request, async () => {
    const { projectId, collectionId, requestId, name, draft } = await workspaceInput(request);
    return updateSavedRequest(idOf(projectId), idOf(collectionId), idOf(requestId), nameOf(name), savedDraft(draft));
  });
}

export async function DELETE(request: Request) {
  return workspaceResponse(request, async () => {
    const { projectId, collectionId, requestId } = await workspaceInput(request);
    return deleteSavedRequest(idOf(projectId), idOf(collectionId), idOf(requestId));
  });
}
