/** Purpose: Defines browser-safe collaboration settings and workspace permissions. */

export type WorkspaceRole = "OWNER" | "EDITOR" | "VIEWER";
export type InvitedRole = Exclude<WorkspaceRole, "OWNER">;
export type WorkspaceSummary = { id: string; name: string; description?: string; type: "PERSONAL" | "PRIVATE" | "TEAM"; role: WorkspaceRole };
export type ProjectOverview = { id: string; workspaceId: string; name: string; description: string };
export type WorkspaceMember = { user: { id: string; name: string; email: string }; role: WorkspaceRole; createdAt: string };
export type WorkspaceInvitation = { id: string; email: string; role: InvitedRole; sentAt: string; expiresAt: string };
export type WorkspaceActivity = { id: string; actor: { name: string } | null; action: string; resourceType: string; resourceId: string; createdAt: string };

export const workspaceHeader = "x-studio-workspace";
export const canEditWorkspace = (role: WorkspaceRole) => role === "OWNER" || role === "EDITOR";
