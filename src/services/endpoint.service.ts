/**
 * Purpose: Handles endpoint definition logic and persistence operations.
 */

import { workspaceDb } from "@/lib/db";
import { savedDraft, type SavedDraft, type SavedRequest } from "@/features/workspace/workspace-data";
import { collectionScope } from "./collection.service";

function requestScope(projectId: string, collectionId: string, requestId: string) {
  return { id: requestId, collectionId, collection: collectionScope(projectId, collectionId) };
}

function requestData(name: string, draft: SavedDraft) {
  return { name, ...savedDraft(draft) };
}

export async function getSavedRequest(projectId: string, collectionId: string, requestId: string): Promise<SavedRequest> {
  const row = await workspaceDb().savedRequest.findUniqueOrThrow({ where: requestScope(projectId, collectionId, requestId) });
  return { ...savedDraft(row), id: row.id, name: row.name, collectionId: row.collectionId };
}

export function createSavedRequest(projectId: string, collectionId: string, name: string, draft: SavedDraft) {
  return workspaceDb().savedRequest.create({
    data: { ...requestData(name, draft), collection: { connect: collectionScope(projectId, collectionId) } },
    select: { id: true },
  });
}

export function updateSavedRequest(projectId: string, collectionId: string, requestId: string, name: string, draft: SavedDraft) {
  return workspaceDb().savedRequest.update({
    where: requestScope(projectId, collectionId, requestId), data: requestData(name, draft), select: { id: true },
  });
}

export function duplicateSavedRequest(projectId: string, collectionId: string, sourceId: string) {
  return workspaceDb().$transaction(async (tx) => {
    const source = await tx.savedRequest.findUniqueOrThrow({ where: requestScope(projectId, collectionId, sourceId) });
    return tx.savedRequest.create({
      data: { ...requestData(source.name.slice(0, 93) + " (copy)", savedDraft(source)), collection: { connect: collectionScope(projectId, collectionId) } },
      select: { id: true },
    });
  });
}

export function deleteSavedRequest(projectId: string, collectionId: string, requestId: string) {
  return workspaceDb().savedRequest.delete({ where: requestScope(projectId, collectionId, requestId), select: { id: true } });
}
