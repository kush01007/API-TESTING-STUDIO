/** Purpose: Reads a bounded page of activity for a workspace member. */

import { idOf } from "@/features/workspace/workspace-data";
import { workspaceResponse } from "@/features/workspace/workspace-route";
import { listWorkspaceActivity } from "@/services/teamWorkspace.service";

export async function GET(request: Request) {
  return workspaceResponse(request, async (user) => {
    const params = new URL(request.url).searchParams;
    const after = params.get("after");
    return listWorkspaceActivity(idOf(params.get("workspaceId")), user.id, after === null ? undefined : idOf(after));
  });
}
