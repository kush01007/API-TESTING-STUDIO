/** Purpose: Resolves tenant membership and serializes workspace changes with role changes. */

import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { canEditWorkspace, type WorkspaceSummary } from "@/features/workspace/team-data";
import { workspaceDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";

export type WorkspaceTransaction = Prisma.TransactionClient;
export type WorkspaceAccess = WorkspaceSummary & { userId: string };
export type WorkspacePermission = "view" | "edit" | "admin";

export const workspaceNotFound = () => jsonResponse({ message: "The workspace resource was not found." }, 404);
export const teamOnly = () => jsonResponse({ message: "This action is available only in team workspaces." }, 403);

export async function provisionPersonalWorkspace(tx: WorkspaceTransaction, userId: string) {
  // A deterministic ID allows safe retries without introducing another ownership field.
  await tx.workspace.upsert({
    where: { id: userId }, update: {},
    create: { id: userId, name: "Personal workspace", type: "PERSONAL" },
    select: { id: true },
  });
  await tx.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId: userId, userId } }, update: {},
    create: { workspaceId: userId, userId, role: "OWNER" }, select: { userId: true },
  });
}

export async function workspaceAccess(tx: WorkspaceTransaction, workspaceId: string, userId: string, permission: WorkspacePermission) {
  const membership = await tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true, workspace: { select: { id: true, name: true, type: true, description: true, privateOwnerId: true } } },
  });
  if (!membership || (membership.workspace.type !== "TEAM" && (membership.role !== "OWNER" ||
    (membership.workspace.type === "PERSONAL" ? workspaceId : membership.workspace.privateOwnerId) !== userId))) {
    throw workspaceNotFound();
  }
  if ((permission === "edit" && !canEditWorkspace(membership.role)) || (permission === "admin" && membership.role !== "OWNER")) {
    throw jsonResponse({ message: "Your workspace role does not allow this action." }, 403);
  }
  const { id, name, type, description } = membership.workspace;
  return { id, name, type, description, role: membership.role, userId };
}

export async function lockWorkspace(tx: WorkspaceTransaction, workspaceId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId}::uuid FOR UPDATE`;
  if (!rows.length) throw workspaceNotFound();
}

export async function inWorkspace<T>(workspaceId: string, userId: string, permission: WorkspacePermission,
  operation: (tx: WorkspaceTransaction, access: WorkspaceAccess) => Promise<T>, mutate = permission !== "view") {
  const db = workspaceDb();
  return db.$transaction(async (tx) => {
    // Role changes, token acceptance and resource writes acquire the same row lock before checking access.
    if (mutate) await lockWorkspace(tx, workspaceId);
    return operation(tx, await workspaceAccess(tx, workspaceId, userId, permission));
  });
}

type ActivityAction = "created" | "updated" | "deleted" | "invited" | "resent" | "accepted" | "cancelled" | "removed" | "role changed" | "left" | "renamed" | "duplicated";
type ActivityResource = "workspace" | "member" | "invitation" | "project" | "collection" | "saved request" | "environment" | "AI settings";

export async function recordWorkspaceActivity(tx: WorkspaceTransaction, access: Pick<WorkspaceAccess, "id" | "userId">,
  action: ActivityAction, resourceType: ActivityResource, resourceId: string) {
  await tx.workspaceActivity.create({ data: { workspaceId: access.id, actorId: access.userId, action, resourceId, resourceType } });
}
