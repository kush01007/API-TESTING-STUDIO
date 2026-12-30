/** Purpose: Manages CLI access credentials from the verified, same-origin Workbench. */

import { currentUser } from "@/lib/auth";
import { jsonResponse, readJson } from "@/lib/http";
import { isStudioRequest, matchesAccount } from "@/lib/security/studioRequest";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { listCiCredentials, manageCiCredential } from "@/services/ci-credentials";

async function handle(request: Request) {
  try {
    if (!isStudioRequest(request)) return jsonResponse({ message: "A same-origin request is required." }, 403);
    const user = await currentUser();
    if (!user || !matchesAccount(request, user.id)) return jsonResponse({ message: "Sign in again to continue." }, 401);
    if (!user.emailVerified) return jsonResponse({ message: "Verify your email to continue." }, 403);
    const workspace = idOf(request.headers.get(workspaceHeader));
    if (request.method === "GET") return jsonResponse({ items: await listCiCredentials(workspace, user.id) });
    const body = await readJson(request, 4096);
    return body.ok ? jsonResponse(await manageCiCredential(workspace, user.id, body.value)) : jsonResponse({ message: body.message }, body.status);
  } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceInputError) return jsonResponse({ message: error.message }, 400);
    return jsonResponse({ message: "Credential management is unavailable." }, 503);
  }
}

export const GET = handle;
export const POST = handle;
