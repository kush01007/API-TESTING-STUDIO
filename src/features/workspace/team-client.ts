/** Purpose: Sends same-origin workspace requests with an explicit tenant context. */

import { studioClientHeaders } from "@/features/account/account-client";
import { workspaceHeader } from "./team-data";

export class WorkspaceRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

// Keep last-known values only during transient failures, never after an access or scope rejection.
export function canRetainWorkspaceData(error: unknown) {
  return !(error instanceof WorkspaceRequestError) || error.status === 429 || error.status >= 500;
}

export async function teamRequest<T>(path: string, method = "GET", body?: object, signal?: AbortSignal, workspaceId?: string): Promise<T> {
  const response = await fetch(`/api/workspace/${path}`, {
    method, signal, headers: { ...studioClientHeaders(), ...(workspaceId && { [workspaceHeader]: workspaceId }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new WorkspaceRequestError(data?.message ?? "Could not reach the workspace.", response.status, data?.code);
  return data as T;
}
