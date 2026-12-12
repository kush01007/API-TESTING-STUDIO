/**
 * Purpose: Handles endpoint definition logic and persistence operations.
 */

import { savedDraft, type SavedDraft, type SavedRequest } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { collectionScope } from "./collection.service";
import { recordWorkspaceActivity, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import { Prisma } from "@/generated/prisma/client";

function requestScope(workspaceId: string, projectId: string, collectionId: string | null, requestId: string) {
  return { id: requestId, projectId, ...(collectionId ? { collectionId } : { collectionId: null }),
    project: { id: projectId, workspaceId }, ...(collectionId ? { collection: collectionScope(workspaceId, projectId, collectionId) } : {}) };
}

function requestData(name: string, draft?: SavedDraft) {
  return draft ? { name, ...savedDraft(draft) } : { name, method: null, url: null, timeoutMs: null, config: Prisma.DbNull };
}

export async function getSavedRequest(tx: WorkspaceTransaction, workspaceId: string, projectId: string, collectionId: string | null, requestId: string): Promise<SavedRequest> {
  const row = await tx.savedRequest.findUniqueOrThrow({ where: requestScope(workspaceId, projectId, collectionId, requestId) });
  const incomplete = row.method === null;
  return { ...(incomplete ? { method: null, url: null, timeoutMs: null, config: null } : savedDraft(row)),
    id: row.id, name: row.name, collectionId: row.collectionId, revision: row.updatedAt.toISOString(), incomplete };
}

export async function createSavedRequest(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, collectionId: string | null, name: string,
  draft?: SavedDraft) {
  const request = await tx.savedRequest.create({
    data: { ...requestData(name, draft), project: { connect: { id: projectId, workspaceId: access.id } },
      ...(collectionId ? { collection: { connect: collectionScope(access.id, projectId, collectionId) } } : {}) },
    select: { id: true, updatedAt: true },
  });
  await recordWorkspaceActivity(tx, access, "created", "saved request", request.id);
  return { id: request.id, revision: request.updatedAt.toISOString() };
}

export async function updateSavedRequest(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, collectionId: string | null, requestId: string,
  name: string, draft: SavedDraft | undefined, revision?: string) {
  const where = requestScope(access.id, projectId, collectionId, requestId);
  const { updatedAt } = await tx.savedRequest.findUniqueOrThrow({ where, select: { updatedAt: true } });
  // All request writes hold the workspace mutation lock. Advance even if two saves share a millisecond.
  if (revision !== undefined && revision !== updatedAt.toISOString()) {
    throw jsonResponse({ message: "This request changed elsewhere. Use Save as new to keep this draft or reopen the saved version." }, 409);
  }
  const request = await tx.savedRequest.update({
    where, data: { ...requestData(name, draft), updatedAt: new Date(Math.max(Date.now(), updatedAt.getTime() + 1)) },
    select: { id: true, updatedAt: true },
  });
  await recordWorkspaceActivity(tx, access, "updated", "saved request", request.id);
  return { id: request.id, revision: request.updatedAt.toISOString() };
}

export async function duplicateSavedRequest(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, collectionId: string | null, sourceId: string) {
  const source = await tx.savedRequest.findUniqueOrThrow({ where: requestScope(access.id, projectId, collectionId, sourceId) });
  return createSavedRequest(tx, access, projectId, collectionId, source.name.slice(0, 93) + " (copy)",
    source.method === null ? undefined : savedDraft(source));
}

export async function deleteSavedRequest(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, collectionId: string | null, requestId: string) {
  const request = await tx.savedRequest.delete({ where: requestScope(access.id, projectId, collectionId, requestId), select: { id: true } });
  await recordWorkspaceActivity(tx, access, "deleted", "saved request", request.id);
  return request;
}
