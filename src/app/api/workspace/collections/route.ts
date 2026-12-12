/** Purpose: Manages collections within the specified local project. */

import { idOf, nameOf, optionalId } from "@/features/workspace/workspace-data";
import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { createCollection, deleteCollection, updateCollection } from "@/services/collection.service";

export async function POST(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId, parentCollectionId, name }) => {
    return createCollection(tx, access, idOf(projectId), nameOf(name), optionalId(parentCollectionId));
  }, 201);
}

export async function PATCH(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId, collectionId, parentCollectionId, name }) => {
    return updateCollection(tx, access, idOf(projectId), idOf(collectionId), nameOf(name),
      parentCollectionId === undefined ? undefined : optionalId(parentCollectionId));
  });
}

export async function DELETE(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, { projectId, collectionId }) => {
    return deleteCollection(tx, access, idOf(projectId), idOf(collectionId));
  });
}
