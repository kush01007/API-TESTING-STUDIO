/** Purpose: Stages and clears invitation links without granting account or workspace access. */

import { pendingInvitation, setPendingInvitation } from "@/features/workspace/invitation-context";
import { workspaceResponse } from "@/features/workspace/workspace-route";
import { workspaceEnabled } from "@/lib/env";
import { jsonResponse, readJson } from "@/lib/http";
import { hashOpaqueToken } from "@/lib/security/opaqueToken";
import { reserveAuthAttempt } from "@/lib/security/rateLimiter";
import { isStudioRequest } from "@/lib/security/studioRequest";
import { acceptWorkspaceInvitation, reviewWorkspaceInvitation } from "@/services/workspaceInvitation.service";

export async function GET(request: Request) {
  return workspaceResponse(request, async (user) => reviewWorkspaceInvitation(await pendingInvitation(), user.email));
}

export async function POST(request: Request) {
  if (!workspaceEnabled()) return jsonResponse({ message: "Persistent workspace is disabled." }, 404);
  if (!isStudioRequest(request)) return jsonResponse({ message: "A same-origin request is required." }, 403);
  const input = await readJson(request, 512);
  if (!input.ok) return jsonResponse({ message: input.message }, input.status);
  const token = input.value && typeof input.value === "object" && "token" in input.value ? input.value.token : null;
  if (typeof token !== "string" || !hashOpaqueToken(token)) return jsonResponse({ message: "This invitation link is invalid." }, 400);
  await setPendingInvitation(token);
  return jsonResponse({});
}

export async function PATCH(request: Request) {
  return workspaceResponse(request, async (user) => {
    const attempt = reserveAuthAttempt("acceptInvite", user.id);
    if (!attempt.allowed) throw jsonResponse({ message: "Too many attempts. Try again later." }, 429,
      { "Retry-After": String(attempt.retryAfter) });
    const result = await acceptWorkspaceInvitation(await pendingInvitation(), user.id);
    await setPendingInvitation("", 0);
    return result;
  });
}

export async function DELETE(request: Request) {
  if (!isStudioRequest(request)) return jsonResponse({ message: "A same-origin request is required." }, 403);
  await setPendingInvitation("", 0);
  return jsonResponse({});
}
