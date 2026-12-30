/**
 * Purpose: Sends scoped request configurations from the editor to the execution service.
 */

import { studioClientHeaders } from "@/features/account/account-client";
import type { HttpRequest } from "@/engine/types/request.types";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { workspaceHeader } from "@/features/workspace/team-data";
import { environmentHeader, environmentRevisionHeader, projectHeader, type EnvironmentScope } from "@/features/workspace/environment-data";
import { historyProjectHeader, historyRequestHeader } from "@/features/workspace/history-data";

export function playgroundHeaders(workspaceId?: string, environment?: EnvironmentScope) {
  return { ...studioClientHeaders(), ...(workspaceId && { [workspaceHeader]: workspaceId }), ...(environment && {
    [projectHeader]: environment.projectId, [environmentHeader]: environment.environmentId,
    ...(environment.revision && { [environmentRevisionHeader]: environment.revision }),
  }) };
}

export function historyHeaders(projectId?: string, requestId?: string) {
  return { ...(projectId && { [historyProjectHeader]: projectId }), ...(requestId && { [historyRequestHeader]: requestId }) };
}

export async function executePlaygroundRequest(config: HttpRequest, workspaceId?: string, environment?: EnvironmentScope,
  tracking?: { headers: Record<string, string>; signal: AbortSignal }) {
  const response = await fetch("/api/playground/request", {
    method: "POST",
    headers: { ...playgroundHeaders(workspaceId, environment), ...tracking?.headers },
    signal: tracking?.signal,
    body: JSON.stringify(config),
  });
  const result = await response.json() as RequestExecutionResult & { runId?: string; historyError?: string };
  if (!result || !["response", "invalid-request", "network-error", "timeout", "cancelled"].includes(result.kind)) {
    throw new Error("The playground returned an unexpected response.");
  }
  return { result, status: response.status };
}

export async function sendPlaygroundRequest(config: HttpRequest, workspaceId?: string, environment?: EnvironmentScope) {
  return (await executePlaygroundRequest(config, workspaceId, environment)).result;
}
