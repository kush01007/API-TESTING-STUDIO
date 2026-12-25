/** Purpose: Provides same-origin, role-scoped access to Workbench schedules and their results. */

import { workspaceResponse, workspaceInput } from "@/features/workspace/workspace-route";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf } from "@/features/workspace/workspace-data";
import { readSchedules, writeSchedule } from "@/services/schedules";

export function GET(request: Request) {
  return workspaceResponse(request, ({ id }) => {
    const params = new URL(request.url).searchParams;
    return readSchedules({ actorId: id, workspaceId: idOf(request.headers.get(workspaceHeader)), projectId: idOf(params.get("project")) }, params);
  });
}

export function POST(request: Request) {
  return workspaceResponse(request, async ({ id }) => {
    const data = await workspaceInput(request);
    return writeSchedule({ actorId: id, workspaceId: idOf(request.headers.get(workspaceHeader)), projectId: idOf(data.projectId) }, data);
  });
}
