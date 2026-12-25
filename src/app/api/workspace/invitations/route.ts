/** Purpose: Lets an authorized team owner send, resend and cancel invitations. */

import { validateEmail } from "@/features/account/account-input";
import { invitedRoleOf } from "@/features/workspace/team-input";
import { idOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceInput, workspaceResponse } from "@/features/workspace/workspace-route";
import { reserveAuthAttempt } from "@/lib/security/rateLimiter";
import { jsonResponse } from "@/lib/http";
import { cancelWorkspaceInvitation, sendWorkspaceInvitation } from "@/services/workspaceInvitation.service";

function checkSendLimit(userId: string) {
  const attempt = reserveAuthAttempt("invite", userId);
  if (!attempt.allowed) throw jsonResponse({ message: "Too many invitations. Try again later." }, 429,
    { "Retry-After": String(attempt.retryAfter) });
}

export async function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { workspaceId, email, role, linkOnly } = await workspaceInput(request);
    const address = validateEmail(email);
    if (!address.ok) throw new WorkspaceInputError(address.message);
    checkSendLimit(user.id);
    return sendWorkspaceInvitation(idOf(workspaceId), user.id, { email: address.value, role: invitedRoleOf(role) }, linkOnly === true);
  }, 201);
}

export async function PATCH(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { workspaceId, invitationId, linkOnly } = await workspaceInput(request);
    checkSendLimit(user.id);
    return sendWorkspaceInvitation(idOf(workspaceId), user.id, { invitationId: idOf(invitationId) }, linkOnly === true);
  });
}

export async function DELETE(request: Request) {
  return workspaceResponse(request, async (user) => {
    const { workspaceId, invitationId } = await workspaceInput(request);
    return cancelWorkspaceInvitation(idOf(workspaceId), user.id, idOf(invitationId));
  });
}
