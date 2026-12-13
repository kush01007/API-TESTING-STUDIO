/** Purpose: Tracks saved requests by ID and retries a save after a location-only change. */

import type { CollectionSummary, ProjectSummary, SavedDraft } from "@/features/workspace/workspace-data";
import { locateWorkspaceRequest, writeWorkspaceRequest } from "@/features/workspace/workspace-request-client";
import { WorkspaceRequestError } from "@/features/workspace/team-client";

export function requestFolder(folders: CollectionSummary[], requestId: string): string | null {
  for (const folder of folders) {
    if (folder.requests.some(({ id }) => id === requestId)) return folder.id;
    const nested = requestFolder(folder.children, requestId);
    if (nested) return nested;
  }
  return null;
}

/** Undefined means absent from this catalog. Null is a known project-root location. */
export function catalogRequestLocation(project: ProjectSummary, requestId: string) {
  if (project.requests.some(({ id }) => id === requestId)) return null;
  return requestFolder(project.collections, requestId) ?? undefined;
}

export async function saveLocatedRequest(workspaceId: string, projectId: string, requestId: string,
  collectionId: string | null, name: string, draft: SavedDraft, revision: string) {
  const write = (folder: string | null) => writeWorkspaceRequest(workspaceId,
    { projectId, collectionId: folder, requestId }, name, draft, revision);
  try { return { ...await write(collectionId), collectionId, relocated: false }; }
  catch (error) {
    if (!(error instanceof WorkspaceRequestError) || error.status !== 404) throw error;
    const latest = await locateWorkspaceRequest(workspaceId, projectId, requestId).catch((failure: unknown) => {
      if (failure instanceof WorkspaceRequestError && failure.status === 404 && failure.code !== "request-missing") {
        throw new WorkspaceRequestError("The request's project is no longer available. Use Save as new to keep this draft in an accessible project.", 404, "request-inaccessible");
      }
      throw failure;
    });
    if (latest.revision !== revision) {
      throw new WorkspaceRequestError("This request changed elsewhere. Use Save as new to keep this draft or reopen the saved version.", 409, "request-revision-conflict");
    }
    if (latest.collectionId === collectionId) throw error;
    // Retry exactly once with the original revision. The write itself still checks it under the lock.
    return { ...await write(latest.collectionId), collectionId: latest.collectionId, relocated: true };
  }
}
