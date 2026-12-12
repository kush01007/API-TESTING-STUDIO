/** Purpose: Shares persisted request operations between the legacy Explorer and the workbench. */

import { teamRequest, WorkspaceRequestError } from "./team-client";
import type { ProjectSummary, SavedDraft, SavedRequest } from "./workspace-data";

export type RequestScope = { projectId: string; collectionId: string | null; requestId: string };

export function loadWorkspaceRequest(workspaceId: string | undefined, scope: RequestScope, signal?: AbortSignal) {
  const query = new URLSearchParams({ projectId: scope.projectId, requestId: scope.requestId });
  if (scope.collectionId) query.set("collectionId", scope.collectionId);
  return teamRequest<SavedRequest>(`requests?${query}`, "GET", undefined, signal, workspaceId);
}

export function writeWorkspaceRequest(workspaceId: string | undefined, scope: { projectId: string; collectionId?: string | null; requestId?: string },
  name: string, draft?: SavedDraft, revision?: string) {
  return teamRequest<{ id: string; revision: string }>("requests", scope.requestId ? "PATCH" : "POST",
    { ...scope, name, draft, revision }, undefined, workspaceId);
}

export async function renameWorkspaceRequest(workspaceId: string | undefined, scope: RequestScope, name: string, revision?: string) {
  const { method, url, timeoutMs, config, revision: previousRevision } = await loadWorkspaceRequest(workspaceId, scope);
  if (method === null || !url || timeoutMs === null || !config) throw new WorkspaceRequestError("Save the incomplete request configuration before renaming it.", 400);
  if (revision && revision !== previousRevision) {
    throw new WorkspaceRequestError("This request changed elsewhere. Cancel renaming to keep the open draft or reopen the saved version.", 409);
  }
  const written = await writeWorkspaceRequest(workspaceId, scope, name, { method, url, timeoutMs, config }, previousRevision);
  return { ...written, previousRevision };
}

export function duplicateWorkspaceRequest(workspaceId: string | undefined, { requestId, ...scope }: RequestScope, signal?: AbortSignal) {
  return teamRequest<{ id: string }>("requests", "POST", { ...scope, sourceId: requestId }, signal, workspaceId);
}

export type ExplorerResourceRef = { kind: "folder" | "request"; id: string };
export function operateWorkspaceResources(workspaceId: string | undefined, projectId: string,
  operation: "move" | "copy" | "delete", resources: ExplorerResourceRef[], destinationId: string | null) {
  return teamRequest<{ operation: string; resources: { kind: string; sourceId: string; id: string; name: string; parentId?: string | null }[];
    removedRequests: string[]; removedFolders: string[]; projects: ProjectSummary[] }>("explorer-operations", "POST",
    { projectId, operation, resources, destinationId }, undefined, workspaceId);
}
