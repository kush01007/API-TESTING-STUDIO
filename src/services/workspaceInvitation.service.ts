/** Purpose: Issues, delivers and atomically accepts single-use membership invitations. */

import "server-only";
import type { InvitedRole } from "@/features/workspace/team-data";
import { workspaceDb } from "@/lib/db";
import { emailDeliveryConfigured, sendTransactionalEmail } from "@/lib/email/brevo";
import { appOrigin } from "@/lib/env";
import { jsonResponse } from "@/lib/http";
import { lockAccount } from "@/lib/security/accountLock";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/security/opaqueToken";
import { inWorkspace, lockWorkspace, recordWorkspaceActivity, teamOnly, workspaceNotFound } from "./workspace-access";

const days = 7 * 24 * 60 * 60_000;
const cooldown = 60_000;
const activeMember = () => jsonResponse({ message: "This address already belongs to a workspace member." }, 409);
const invalidInvitation = () => jsonResponse({ message: "This invitation is invalid, expired, cancelled, or already accepted." }, 410);
const wrongAccount = () => jsonResponse({ message: "Sign in with the verified email address that received the invitation." }, 403);

export async function sendWorkspaceInvitation(workspaceId: string, userId: string, destination: { email: string; role: InvitedRole } | { invitationId: string }, linkOnly = false) {
  const issued = await inWorkspace(workspaceId, userId, "admin", async (tx, access) => {
    if (access.type !== "TEAM") throw teamOnly();
    const origin = appOrigin();
    if (!origin || !linkOnly && !emailDeliveryConfigured()) throw jsonResponse({ message: "Invitation email is unavailable. Create a link to share directly.", }, 503);
    const resend = "invitationId" in destination;
    const current = resend
      ? await tx.workspaceInvitation.findUnique({ where: { id: destination.invitationId, workspaceId, status: "PENDING" } })
      : await tx.workspaceInvitation.findFirst({ where: { workspaceId, email: destination.email }, orderBy: { sentAt: "desc" } });
    const recipient = "email" in destination ? destination : current;
    if (!recipient) throw workspaceNotFound();
    const { email, role } = recipient;
    const now = new Date();
    if (await tx.workspaceMember.findFirst({ where: { workspaceId, user: { email } }, select: { userId: true } })) throw activeMember();
    if (!resend && current?.status === "PENDING" && current.expiresAt > now) {
      throw jsonResponse({ message: "An invitation is already pending. Use Resend or Cancel." }, 409);
    }
    if (current && now.getTime() - current.sentAt.getTime() < cooldown) {
      const retryAfter = Math.ceil((current.sentAt.getTime() + cooldown - now.getTime()) / 1000);
      throw jsonResponse({ message: "Wait a minute before sending another invitation to this address." }, 429, { "Retry-After": String(retryAfter) });
    }
    const token = newOpaqueToken();
    const data = { email, role, invitedById: userId, sentAt: now, expiresAt: new Date(now.getTime() + days), tokenHash: hashOpaqueToken(token)! };
    const select = { id: true, email: true, role: true, sentAt: true, expiresAt: true } as const;
    const invitation = current?.status === "PENDING"
      ? await tx.workspaceInvitation.update({ where: { id: current.id }, data, select })
      : await tx.workspaceInvitation.create({ data: { ...data, workspaceId }, select });
    await recordWorkspaceActivity(tx, access, resend ? "resent" : "invited", "invitation", invitation.id);
    return { invitation, origin, token, workspaceName: access.name };
  });

  const link = new URL("/invitations/accept", issued.origin);
  link.hash = new URLSearchParams({ token: issued.token }).toString();
  if (linkOnly) return { invitation: issued.invitation, link: link.href };
  const name = issued.workspaceName.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
  const role = issued.invitation.role === "EDITOR" ? "Editor" : "Viewer";
  const acceptedByProvider = await sendTransactionalEmail({ email: issued.invitation.email, name: "API Testing Studio invitee" }, {
    subject: "Your API Testing Studio workspace invitation",
    textContent: `You were invited to ${issued.workspaceName} as a ${role}. Open ${link.href} and sign in with this email address to accept. The invitation expires in seven days.`,
    htmlContent: `<p>You were invited to <strong>${name}</strong> as a ${role}.</p><p><a href="${link.href}">Review workspace invitation</a></p><p>Sign in with this email address to accept. The invitation expires in seven days.</p>`,
  });
  return { invitation: issued.invitation, acceptedByProvider };
}

export async function cancelWorkspaceInvitation(workspaceId: string, userId: string, invitationId: string) {
  return inWorkspace(workspaceId, userId, "admin", async (tx, access) => {
    if (access.type !== "TEAM") throw teamOnly();
    const row = await tx.workspaceInvitation.update({
      where: { id: invitationId, workspaceId, status: "PENDING" },
      data: { status: "CANCELLED", resolvedAt: new Date() }, select: { id: true },
    });
    await recordWorkspaceActivity(tx, access, "cancelled", "invitation", row.id);
    return row;
  });
}

export async function reviewWorkspaceInvitation(token: unknown, email: string) {
  const tokenHash = hashOpaqueToken(token);
  if (!tokenHash) throw invalidInvitation();
  const row = await workspaceDb().workspaceInvitation.findUnique({
    where: { tokenHash, workspace: { type: "TEAM" } },
    select: { email: true, role: true, status: true, expiresAt: true, workspace: { select: { name: true } } },
  });
  if (!row) throw invalidInvitation();
  if (row.email !== email) throw wrongAccount();
  if (row.status === "CANCELLED") throw jsonResponse({ message: "This invitation was revoked. Ask the workspace owner for a new link." }, 410);
  if (row.status === "ACCEPTED") throw jsonResponse({ message: "You already accepted this invitation. Dismiss it to open your workspaces." }, 410);
  if (row.expiresAt && row.expiresAt <= new Date()) throw jsonResponse({ message: "This invitation expired. Ask the workspace owner to resend it." }, 410);
  return { workspaceName: row.workspace.name, role: row.role };
}

export async function acceptWorkspaceInvitation(token: unknown, userId: string) {
  const tokenHash = hashOpaqueToken(token);
  if (!tokenHash) throw invalidInvitation();
  const db = workspaceDb();
  const candidate = await db.workspaceInvitation.findUnique({ where: { tokenHash, status: "PENDING" }, select: { workspaceId: true } });
  if (!candidate) throw invalidInvitation();
  return db.$transaction(async (tx) => {
    const { workspaceId } = candidate;
    await lockWorkspace(tx, workspaceId);
    if (!(await lockAccount(tx, userId))) throw wrongAccount();
    const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
    const now = new Date();
    const invitation = await tx.workspaceInvitation.findUnique({
      where: { tokenHash, workspaceId, status: "PENDING", expiresAt: { gt: now }, workspace: { type: "TEAM" } },
      select: { id: true, email: true, role: true },
    });
    if (!invitation || invitation.role === "OWNER") throw invalidInvitation();
    if (!user?.emailVerifiedAt || user.email !== invitation.email) throw wrongAccount();
    if (await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { userId: true } })) throw activeMember();
    await tx.workspaceMember.create({ data: { workspaceId, userId, role: invitation.role } });
    await tx.workspaceInvitation.update({ where: { id: invitation.id }, data: { status: "ACCEPTED", resolvedAt: now } });
    await recordWorkspaceActivity(tx, { id: workspaceId, userId }, "accepted", "invitation", invitation.id);
    return { id: workspaceId };
  });
}
