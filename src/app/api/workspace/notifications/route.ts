/** Purpose: Scopes notifications and delivery settings to the authenticated workspace. */

import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { readNotifications, changeNotifications } from "@/services/notifications";

export function GET(request: Request) {
  return workspaceResourceResponse(request, (tx, access) => readNotifications(tx, access, new URL(request.url).searchParams));
}

export function POST(request: Request) {
  return workspaceResourceResponse(request, changeNotifications);
}
