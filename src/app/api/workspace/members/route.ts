/** Purpose: Applies authorized role changes, member removals and self-service departures. */

import { invitedRoleOf } from "@/features/workspace/team-input";
import { idOf } from "@/features/workspace/workspace-data";
import { workspaceInput, workspaceResponse } from "@/features/workspace/workspace-route";
import { leaveTeam, manageMember } from "@/services/teamWorkspace.service";

export async function PATCH(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { workspaceId, memberId, role } = await workspaceInput(request);
    return manageMember(idOf(workspaceId), user.id, idOf(memberId), invitedRoleOf(role));
  });
}

export async function DELETE(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { workspaceId, memberId } = await workspaceInput(request);
    const id = idOf(workspaceId);
    return memberId === undefined ? leaveTeam(id, user.id) : manageMember(id, user.id, idOf(memberId));
  });
}
