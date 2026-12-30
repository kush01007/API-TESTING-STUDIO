/** Purpose: Resolves the verified workspace entry shared by the legacy app and workbench. */

import "server-only";
import { withWorkbenchReturn } from "@/features/account/workbench-return";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { workspaceEnabled } from "@/lib/env";
import { listWorkspaces } from "@/services/teamWorkspace.service";
import { getAccountSettings } from "@/services/accountSettings.service";
import { invitationPath, pendingInvitation } from "./invitation-context";
import { idOf } from "./workspace-data";
import { workspaceSection } from "./workspace-location";

export type WorkspaceSearchParams = Record<string, string | string[] | undefined>;

export async function workspaceEntry(searchParams: Promise<WorkspaceSearchParams>, workbench = false, includeAccount = false) {
  const user = workspaceEnabled() ? await currentUser().catch(() => null) : null;
  if (!user) redirect(withWorkbenchReturn("/login", workbench));
  if (!user.emailVerified) redirect(withWorkbenchReturn("/verify-email", workbench));
  if (await pendingInvitation()) redirect(withWorkbenchReturn(invitationPath, workbench));

  const [workspaces, params, account] = await Promise.all([
    listWorkspaces(user.id).catch(() => null), searchParams, includeAccount ? getAccountSettings(user.id).catch(() => null) : null,
  ]);
  const selected = workspaces?.find((workspace) => workspace.id === params.workspace);
  const active = selected ?? workspaces?.find((workspace) => workspace.type === "PERSONAL");
  const invalidScope = Boolean(params.workspace && !selected);
  let initialRequest: { projectId: string; collectionId: string; requestId: string } | undefined;
  if (!invalidScope && active && (params.view === "assertions" || ["request", "tests", "regression"].includes(workspaceSection(params.view)))) {
    try { initialRequest = { projectId: idOf(params.project), collectionId: idOf(params.folder), requestId: idOf(params.request) }; }
    catch { /* Incomplete or invalid resource links leave the project selected. */ }
  }
  return {
    initialRequest,
    ...(includeAccount && { account }),
    user: { id: user.id, name: user.name, email: user.email },
    development: process.env.NODE_ENV === "development",
    initialWorkspaces: workspaces ?? [],
    initialWorkspace: active,
    initialProjectId: !invalidScope && typeof params.project === "string" ? params.project : undefined,
    initialSection: !invalidScope && (params.view !== "settings" || active?.type === "TEAM" || workbench) ? workspaceSection(params.view) : "projects" as const,
    initialError: !workspaces ? "Could not load your workspaces." : invalidScope ? "The requested workspace is unavailable." : "",
  };
}
