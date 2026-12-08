/** Purpose: Manages collections within the specified local project. */

import { idOf, nameOf } from "@/features/workspace/workspace-data";
import { workspaceInput, workspaceResponse } from "@/features/workspace/workspace-route";
import { createCollection, deleteCollection, updateCollection } from "@/services/collection.service";

export async function POST(request: Request) {
  return workspaceResponse(request, async () => {
    const { projectId, name } = await workspaceInput(request);
    return createCollection(idOf(projectId), nameOf(name));
  }, 201);
}

export async function PATCH(request: Request) {
  return workspaceResponse(request, async () => {
    const { projectId, collectionId, name } = await workspaceInput(request);
    return updateCollection(idOf(projectId), idOf(collectionId), nameOf(name));
  });
}

export async function DELETE(request: Request) {
  return workspaceResponse(request, async () => {
    const { projectId, collectionId } = await workspaceInput(request);
    return deleteCollection(idOf(projectId), idOf(collectionId));
  });
}
