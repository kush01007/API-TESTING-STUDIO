/** Purpose: Applies workspace authentication and tenant scope to monitoring reads and actions. */

import { workspaceResponse, workspaceInput } from "@/features/workspace/workspace-route";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf } from "@/features/workspace/workspace-data";
import { readMonitors, writeMonitor } from "@/services/monitors";

export function GET(request: Request) {
  return workspaceResponse(request, ({ id }) => {
    const params = new URL(request.url).searchParams;
    return readMonitors({ actorId: id, workspaceId: idOf(request.headers.get(workspaceHeader)), projectId: idOf(params.get("project")) }, params);
  });
}

export function POST(request: Request) {
  return workspaceResponse(request, async ({ id }) => {
    const data = await workspaceInput(request);
    return writeMonitor({ actorId: id, workspaceId: idOf(request.headers.get(workspaceHeader)), projectId: idOf(data.projectId) }, data);
  });
}
