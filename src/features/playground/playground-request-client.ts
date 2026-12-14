/**
 * Purpose: Shares the sandbox request transport used by the Playground and regression controls.
 */

import { studioJsonHeaders } from "@/features/account/account-client";
import type { HttpRequest } from "@/engine/types/request.types";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { workspaceHeader } from "@/features/workspace/team-data";
import { environmentHeader, environmentRevisionHeader, projectHeader, type EnvironmentScope } from "@/features/workspace/environment-data";

export function playgroundHeaders(workspaceId?: string, environment?: EnvironmentScope) {
  return { ...studioJsonHeaders, ...(workspaceId && { [workspaceHeader]: workspaceId }), ...(environment && {
    [projectHeader]: environment.projectId, [environmentHeader]: environment.environmentId,
    ...(environment.revision && { [environmentRevisionHeader]: environment.revision }),
  }) };
}

export async function executePlaygroundRequest(config: HttpRequest, workspaceId?: string, environment?: EnvironmentScope,
  tracking?: { headers: Record<string, string>; signal: AbortSignal }) {
  const response = await fetch("/api/playground/request", {
    method: "POST",
    headers: { ...playgroundHeaders(workspaceId, environment), ...tracking?.headers },
    signal: tracking?.signal,
    body: JSON.stringify(config),
  });
  const result = await response.json() as RequestExecutionResult;
  if (!result || !["response", "invalid-request", "network-error", "timeout", "cancelled"].includes(result.kind)) {
    throw new Error("The playground returned an unexpected response.");
  }
  return { result, status: response.status };
}

export async function sendPlaygroundRequest(config: HttpRequest, workspaceId?: string, environment?: EnvironmentScope) {
  return (await executePlaygroundRequest(config, workspaceId, environment)).result;
}
