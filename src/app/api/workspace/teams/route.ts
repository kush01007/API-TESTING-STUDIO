/** Purpose: Lists available workspaces and exposes authorized team settings changes. */

import { descriptionOf, idOf, nameOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceInput, workspaceResponse } from "@/features/workspace/workspace-route";
import { createTeamWorkspace, deleteTeam, getTeamSettings, listWorkspaces, projectOverview, renameTeam } from "@/services/teamWorkspace.service";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = params.get("workspaceId");
  if (params.has("overview")) return workspaceResponse(request, (user) => projectOverview(user.id));
  return workspaceResponse(request, async (user) => id === null
    ? { workspaces: await listWorkspaces(user.id) }
    : getTeamSettings(idOf(id), user.id));
}

export async function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { name, description, type = "TEAM" } = await workspaceInput(request);
    if (type !== "PRIVATE" && type !== "TEAM") throw new WorkspaceInputError("Choose Private or Team.");
    return createTeamWorkspace(user.id, nameOf(name), type, descriptionOf(description));
  }, 201);
}

export async function PATCH(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { workspaceId, name, description } = await workspaceInput(request);
    return renameTeam(idOf(workspaceId), user.id, nameOf(name), description === undefined ? undefined : descriptionOf(description));
  });
}

export async function DELETE(request: Request) {
  return workspaceResponse(request, async (user) => deleteTeam(idOf((await workspaceInput(request)).workspaceId), user.id));
}
