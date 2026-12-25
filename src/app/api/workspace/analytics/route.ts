/** Purpose: Serves real aggregate execution metrics for an authorized project and date range. */

import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { analyticsScope, executionAnalytics } from "@/services/execution-analytics";

export function GET(request: Request) {
  return workspaceResourceResponse(request, (tx, access) =>
    executionAnalytics(tx, access.id, analyticsScope(new URL(request.url).searchParams)));
}
