/** Purpose: Lists, edits and selects project environments with workspace membership checks. */

import { validateEnvironmentVariables } from "@/features/workspace/environment-data";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf, nameOf } from "@/features/workspace/workspace-data";
import { workspaceInput, workspaceResourceResponse, workspaceResponse } from "@/features/workspace/workspace-route";
import { createEnvironment, deleteEnvironment, listEnvironments, readEnvironment, selectEnvironment, updateEnvironment } from "@/services/environment.service";
import { inWorkspace } from "@/services/workspace-access";

export function GET(request: Request) {
  return workspaceResourceResponse(request, async (tx, access) => {
    const params = new URL(request.url).searchParams;
    const projectId = idOf(params.get("projectId"));
    const environmentId = params.get("environmentId");
    return environmentId === null ? listEnvironments(tx, access, projectId) : readEnvironment(tx, access, projectId, idOf(environmentId));
  });
}

export function POST(request: Request) {
  return workspaceResourceResponse(request, (tx, access, { projectId, name, variables, sourceId }) =>
    createEnvironment(tx, access, idOf(projectId), nameOf(name), validateEnvironmentVariables(variables ?? []),
      sourceId === undefined ? undefined : idOf(sourceId)), 201);
}

export function PATCH(request: Request) {
  return workspaceResourceResponse(request, (tx, access, { projectId, environmentId, name, variables, revision }) =>
    updateEnvironment(tx, access, idOf(projectId), idOf(environmentId), nameOf(name), validateEnvironmentVariables(variables), revision));
}

export function DELETE(request: Request) {
  return workspaceResourceResponse(request, (tx, access, { projectId, environmentId }) => deleteEnvironment(tx, access, idOf(projectId), idOf(environmentId)));
}

export function PUT(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { projectId, environmentId } = await workspaceInput(request);
    const workspaceId = request.headers.get(workspaceHeader);
    return inWorkspace(workspaceId === null ? user.id : idOf(workspaceId), user.id, "view", (tx, access) =>
      selectEnvironment(tx, access, idOf(projectId), environmentId === null ? null : idOf(environmentId)), true);
  });
}
