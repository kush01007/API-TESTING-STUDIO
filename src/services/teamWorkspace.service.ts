/** Purpose: Manages team workspace settings, current memberships and paginated activity. */

import "server-only";
import { workspaceDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";
import type { InvitedRole, WorkspaceSummary } from "@/features/workspace/team-data";
import { inWorkspace, recordWorkspaceActivity, teamOnly, workspaceNotFound } from "./workspace-access";

export async function listWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  const memberships = await workspaceDb().workspaceMember.findMany({
    where: { userId, OR: [{ workspace: { type: "TEAM" } }, { workspaceId: userId, workspace: { type: "PERSONAL" }, role: "OWNER" },
      { workspace: { type: "PRIVATE", privateOwnerId: userId }, role: "OWNER" }] },
    select: { role: true, workspace: { select: { id: true, name: true, type: true, description: true } } },
    orderBy: [{ workspace: { type: "asc" } }, { workspace: { name: "asc" } }, { workspaceId: "asc" }],
  });
  return memberships.map(({ workspace, role }) => ({ ...workspace, role }));
}

export async function projectOverview(userId: string) {
  const workspaces = await listWorkspaces(userId);
  const projects = await workspaceDb().project.findMany({
    where: { workspaceId: { in: workspaces.map(({ id }) => id) }, workspace: { members: { some: { userId } } } },
    select: { id: true, name: true, workspaceId: true, description: true }, orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return { workspaces, projects };
}

export async function createTeamWorkspace(userId: string, name: string, type: "PRIVATE" | "TEAM" = "TEAM", description = ""): Promise<WorkspaceSummary> {
  return workspaceDb().$transaction(async (tx) => {
    const workspace = await tx.workspace.create({
      data: { name, type, ...(description && { description }), ...(type === "PRIVATE" && { privateOwnerId: userId }), members: { create: { userId, role: "OWNER" } } },
      select: { id: true, name: true, type: true, description: true },
    });
    await recordWorkspaceActivity(tx, { id: workspace.id, userId }, "created", "workspace", workspace.id);
    return { ...workspace, role: "OWNER" };
  });
}

export async function getTeamSettings(workspaceId: string, userId: string) {
  return inWorkspace(workspaceId, userId, "view", async (tx, access) => {
    if (access.type !== "TEAM") throw teamOnly();
    const members = await tx.workspaceMember.findMany({
      where: { workspaceId }, select: { role: true, createdAt: true, user: { select: { id: true, email: true, name: true } } },
      orderBy: [{ role: "asc" }, { user: { name: "asc" } }, { userId: "asc" }],
    });
    const invitations = access.role === "OWNER" ? await tx.workspaceInvitation.findMany({
      where: { workspaceId, status: "PENDING" },
      select: { id: true, email: true, role: true, sentAt: true, expiresAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }) : [];
    return { workspace: { id: access.id, name: access.name, type: access.type, role: access.role }, members, invitations };
  });
}

export async function renameTeam(workspaceId: string, userId: string, name: string, description?: string) {
  return inWorkspace(workspaceId, userId, "admin", async (tx, access) => {
    const workspace = await tx.workspace.update({ where: { id: workspaceId }, data: { name, description }, select: { id: true, name: true, description: true } });
    await recordWorkspaceActivity(tx, access, "updated", "workspace", workspaceId);
    return workspace;
  });
}

export async function deleteTeam(workspaceId: string, userId: string) {
  return inWorkspace(workspaceId, userId, "admin", (tx, access) => {
    if (access.type === "PERSONAL") throw jsonResponse({ message: "The default personal workspace cannot be deleted." }, 403);
    return tx.workspace.delete({ where: { id: workspaceId, type: access.type }, select: { id: true } });
  });
}

export async function leaveTeam(workspaceId: string, userId: string) {
  return inWorkspace(workspaceId, userId, "view", async (tx, access) => {
    if (access.type !== "TEAM") throw teamOnly();
    if (access.role === "OWNER") throw jsonResponse({ message: "The team owner cannot leave the workspace." }, 403);
    await tx.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId, userId }, role: { not: "OWNER" } } });
    await recordWorkspaceActivity(tx, access, "left", "member", userId);
    return { id: workspaceId };
  }, true);
}

export async function manageMember(workspaceId: string, userId: string, targetId: string, role?: InvitedRole) {
  return inWorkspace(workspaceId, userId, "admin", async (tx, access) => {
    if (access.type !== "TEAM") throw teamOnly();
    if (userId === targetId) throw jsonResponse({ message: "The team owner cannot be removed or demoted." }, 403);
    const where = { workspaceId_userId: { workspaceId, userId: targetId }, role: { not: "OWNER" as const } };
    if (role) await tx.workspaceMember.update({ where, data: { role }, select: { userId: true } });
    else await tx.workspaceMember.delete({ where, select: { userId: true } });
    await recordWorkspaceActivity(tx, access, role ? "role changed" : "removed", "member", targetId);
    return { id: targetId };
  });
}

export async function listWorkspaceActivity(workspaceId: string, userId: string, after?: string) {
  const pageSize = 25;
  return inWorkspace(workspaceId, userId, "view", async (tx, access) => {
    if (access.type !== "TEAM") throw teamOnly();
    const cursor = after ? await tx.workspaceActivity.findUnique({ where: { id: after, workspaceId }, select: { id: true, createdAt: true } }) : null;
    if (after && !cursor) throw workspaceNotFound();
    const rows = await tx.workspaceActivity.findMany({
      where: { workspaceId, ...(cursor && { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] }) },
      select: { id: true, actor: { select: { name: true } }, action: true, resourceType: true, resourceId: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: pageSize + 1,
    });
    const items = rows.slice(0, pageSize);
    return { items, next: rows.length > pageSize ? items.at(-1)?.id ?? null : null };
  });
}
