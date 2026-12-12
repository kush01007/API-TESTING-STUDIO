/** Purpose: Lists available workspaces and exposes authorized team settings changes. */

import { idOf, nameOf } from "@/features/workspace/workspace-data";
import { workspaceInput, workspaceResponse } from "@/features/workspace/workspace-route";
import { createTeamWorkspace, deleteTeam, getTeamSettings, listWorkspaces, renameTeam } from "@/services/teamWorkspace.service";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("workspaceId");
  return workspaceResponse(request, async (user) => id === null
    ? { workspaces: await listWorkspaces(user.id) }
    : getTeamSettings(idOf(id), user.id));
}

export async function POST(request: Request) {
  return workspaceResponse(request, async (user) => createTeamWorkspace(user.id, nameOf((await workspaceInput(request)).name)), 201);
}

export async function PATCH(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { workspaceId, name } = await workspaceInput(request);
    return renameTeam(idOf(workspaceId), user.id, nameOf(name));
  });
}

export async function DELETE(request: Request) {
  return workspaceResponse(request, async (user) => deleteTeam(idOf((await workspaceInput(request)).workspaceId), user.id));
}
