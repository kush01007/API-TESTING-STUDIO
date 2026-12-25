/** Purpose: Authorizes source browsing and binds the GitHub callback to the initiating Studio session. */

import { currentUser } from "@/lib/auth";
import { appOrigin } from "@/lib/env";
import { workspaceResponse, workspaceInput } from "@/features/workspace/workspace-route";
import { idOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceHeader } from "@/features/workspace/team-data";
import { inWorkspace, workspaceNotFound } from "@/services/workspace-access";
import { disconnectGithub, finishGithub, githubSession, repositoryAction, startGithub } from "@/services/github-source";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  try {
    const user = await currentUser();
    if (!user?.emailVerified || !appOrigin()) throw workspaceNotFound();
    const workspace = idOf(state.split(".")[0]);
    await inWorkspace(workspace, user.id, "edit", async () => {}, false);
    return await finishGithub(user.id, workspace, state, params.get("code") ?? "");
  } catch {
    return new Response(null, { status: 303, headers: { Location: "/?view=openapi&source=github-error", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  }
}

export function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const data = await workspaceInput(request);
    const workspace = idOf(request.headers.get(workspaceHeader)), project = idOf(data.projectId);
    await inWorkspace(workspace, user.id, "edit", async (tx) => {
      if (!await tx.project.findFirst({ where: { id: project, workspaceId: workspace }, select: { id: true } })) throw workspaceNotFound();
    }, false);
    if (data.action === "connect") return startGithub(user.id, workspace, project);
    if (data.action === "disconnect") return disconnectGithub(user.id, workspace);
    const { configured, token } = await githubSession(user.id, workspace);
    if (data.action === "status") return { configured, connected: !!token };
    if (!["repositories", "branches", "tree", "files"].includes(String(data.action))) throw new WorkspaceInputError("Choose a repository action.");
    return repositoryAction(data, token, request.signal);
  });
}
