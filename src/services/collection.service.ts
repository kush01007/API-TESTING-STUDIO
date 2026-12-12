/**
 * Purpose: Handles collection management logic and database operations within projects.
 */

import { projectScope } from "./project.service";
import { recordWorkspaceActivity, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";

export function collectionScope(workspaceId: string, projectId: string, collectionId: string) {
  return { id: collectionId, projectId, project: projectScope(workspaceId, projectId) };
}

export async function createCollection(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, name: string, parentCollectionId: string | null = null) {
  if (parentCollectionId) await tx.collection.findUniqueOrThrow({ where: collectionScope(access.id, projectId, parentCollectionId), select: { id: true } });
  const collection = await tx.collection.create({
    data: { name, project: { connect: projectScope(access.id, projectId) },
      ...(parentCollectionId ? { parent: { connect: { id_projectId: { id: parentCollectionId, projectId } } } } : {}) },
    select: { id: true, parentCollectionId: true },
  });
  await recordWorkspaceActivity(tx, access, "created", "collection", collection.id);
  return collection;
}

export async function updateCollection(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, collectionId: string, name: string,
  parentCollectionId?: string | null) {
  const where = collectionScope(access.id, projectId, collectionId);
  await tx.collection.findUniqueOrThrow({ where, select: { id: true, parentCollectionId: true } });
  if (parentCollectionId !== undefined) {
    if (parentCollectionId === collectionId) throw new WorkspaceInputError("A folder cannot be its own parent.");
    if (parentCollectionId) {
      await tx.collection.findUniqueOrThrow({ where: collectionScope(access.id, projectId, parentCollectionId), select: { id: true } });
      const folders = await tx.collection.findMany({ where: { projectId }, select: { id: true, parentCollectionId: true } });
      const parents = new Map(folders.map((folder) => [folder.id, folder.parentCollectionId]));
      let ancestor: string | null | undefined = parentCollectionId;
      while (ancestor) {
        if (ancestor === collectionId) throw new WorkspaceInputError("A folder cannot be moved into its own descendants.");
        ancestor = parents.get(ancestor);
      }
    }
  }
  const collection = await tx.collection.update({
    where, data: { name, ...(parentCollectionId !== undefined && { parentCollectionId }) }, select: { id: true, parentCollectionId: true },
  });
  await recordWorkspaceActivity(tx, access, "updated", "collection", collection.id);
  return collection;
}

export async function deleteCollection(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, collectionId: string) {
  const collection = await tx.collection.delete({ where: collectionScope(access.id, projectId, collectionId), select: { id: true } });
  await recordWorkspaceActivity(tx, access, "deleted", "collection", collection.id);
  return collection;
}
