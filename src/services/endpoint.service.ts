/**
 * Purpose: Handles endpoint definition logic and persistence operations.
 */

import { object, savedDraft, type SavedDraft, type SavedRequest } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { collectionScope } from "./collection.service";
import { projectScope } from "./project.service";
import { recordWorkspaceActivity, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import { Prisma } from "@/generated/prisma/client";

function requestScope(workspaceId: string, projectId: string, collectionId: string | null | undefined, requestId: string) {
  return { id: requestId, projectId, ...(collectionId !== undefined ? { collectionId } : {}),
    project: { id: projectId, workspaceId }, ...(collectionId ? { collection: collectionScope(workspaceId, projectId, collectionId) } : {}) };
}

export function requestData(name: string, draft?: SavedDraft) {
  return draft ? { name, ...savedDraft(draft) } : { name, method: null, url: null, timeoutMs: null, config: Prisma.DbNull };
}

export async function getSavedRequest(tx: WorkspaceTransaction, workspaceId: string, projectId: string, collectionId: string | null | undefined, requestId: string): Promise<SavedRequest> {
  if (collectionId === undefined) {
    const project = await tx.project.findUnique({ where: projectScope(workspaceId, projectId), select: { id: true } });
    if (!project) throw jsonResponse({ code: "request-inaccessible", message: "The workspace resource was not found." }, 404);
  }
  let row;
  try { row = await tx.savedRequest.findUniqueOrThrow({ where: requestScope(workspaceId, projectId, collectionId, requestId) }); }
  catch (error) {
    if (collectionId === undefined && error && typeof error === "object" && "code" in error && error.code === "P2025") {
      throw jsonResponse({ code: "request-missing", message: "This request no longer exists in the project." }, 404);
    }
    throw error;
  }
  return savedDocument(row);
}

function savedDocument(row: { id: string; name: string; collectionId: string | null; method: string | null; updatedAt: Date }): SavedRequest {
  const incomplete = row.method === null;
  return { ...(incomplete ? { method: null, url: null, timeoutMs: null, config: null } : savedDraft(row)),
    id: row.id, name: row.name, collectionId: row.collectionId, revision: row.updatedAt.toISOString(), incomplete };
}

export async function restoreSavedRequests(tx: WorkspaceTransaction, workspaceId: string, projectId: string, ids: string[]) {
  const rows = await tx.savedRequest.findMany({ where: { projectId, project: { workspaceId }, id: { in: ids } } });
  const documents = new Map(rows.map((row) => [row.id, savedDocument(row)]));
  return ids.flatMap((id) => documents.get(id) ?? []);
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
  { name, draft }: { name?: string; draft?: Record<string, unknown> | null }, revision: string) {
  const where = requestScope(access.id, projectId, collectionId, requestId);
  const previous = await tx.savedRequest.findUniqueOrThrow({ where,
    select: { updatedAt: true, method: true, url: true, timeoutMs: true, config: true } });
  const { updatedAt } = previous;
  // All request writes hold the workspace mutation lock. Advance even if two saves share a millisecond.
  if (revision !== updatedAt.toISOString()) {
    throw jsonResponse({ code: "request-revision-conflict", message: "This request changed elsewhere. Use Save as new to keep this draft or reopen the saved version." }, 409);
  }
  let fields: Partial<SavedDraft> | { method: null; url: null; timeoutMs: null; config: typeof Prisma.DbNull } = {};
  if (draft === null) fields = { method: null, url: null, timeoutMs: null, config: Prisma.DbNull };
  else if (draft !== undefined) {
    const patch = draft.config === undefined ? {} : object(draft.config);
    const config = { ...(previous.config == null ? { auth: { type: "none" }, headers: [], queries: [] } : object(previous.config)), ...patch };
    // The legacy structured body and authored body text are two representations of the same field.
    if ("body" in patch && !("bodyText" in patch)) delete config.bodyText;
    fields = savedDraft({ method: previous.method ?? "GET", url: previous.url ?? "", timeoutMs: previous.timeoutMs, ...draft, config });
    // Source provenance belongs to the imported request, regardless of subsequent editor changes.
    const metadata = previous.config && object(previous.config);
    if (metadata && fields.config) {
      for (const key of ["discovery", "inventory"]) {
        if (metadata[key]) Object.assign(fields.config, { [key]: metadata[key] });
      }
    }
  }
  const request = await tx.savedRequest.update({
    where: { ...where, updatedAt }, data: { ...fields, ...(name !== undefined ? { name } : {}), updatedAt: new Date(Math.max(Date.now(), updatedAt.getTime() + 1)) },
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
