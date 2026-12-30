/** Purpose: Gates workspace persistence and translates expected errors into safe HTTP responses. */

import { currentUser, type AccountSession } from "@/lib/auth";
import { observedResponse } from "@/lib/operations";
import { workspaceEnabled } from "@/lib/env";
import { jsonResponse as playgroundJson, readJson } from "@/lib/http";
import { isStudioRequest, matchesAccount } from "@/lib/security/studioRequest";
import { EnvironmentSecretError } from "@/lib/security/environment-secrets";
import { inWorkspace, type WorkspaceAccess, type WorkspaceTransaction } from "@/services/workspace-access";
import { workspaceHeader } from "./team-data";
import { WORKSPACE_BODY_LIMIT, WorkspaceInputError, idOf, object } from "./workspace-data";

type Operation = (user: AccountSession) => Promise<unknown>;

export function workspaceResponse(request: Request, operation: Operation, success = 200) {
  return observedResponse("workspace", () => resolveWorkspace(request, operation, success));
}

async function resolveWorkspace(request: Request, operation: Operation, success = 200): Promise<Response> {
  if (!workspaceEnabled()) {
    return playgroundJson({ message: "Persistent workspace is disabled." }, 404);
  }

  if (!isStudioRequest(request)) {
    return playgroundJson({ message: "A same-origin request is required." }, 403);
  }
  if (!process.env.DATABASE_URL?.trim()) {
    return playgroundJson({ message: "Workspace storage is unavailable. Try again later." }, 503);
  }
  try {
    const user = await currentUser();
    if (!user || !matchesAccount(request, user.id)) return playgroundJson({ message: "Sign in again to continue." }, 401);
    if (!user.emailVerified) return playgroundJson({ message: "Verify your email before opening the workspace." }, 403);
    const result = await operation(user);
    return result instanceof Response ? result : playgroundJson(result, success);
  } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceInputError) return playgroundJson({ message: error.message }, 400);
    if (error instanceof EnvironmentSecretError) return playgroundJson({ message: error.message }, 503);
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === "P2025" || code === "P2018") return playgroundJson({ message: "The workspace resource was not found." }, 404);
    if (code === "P2002" || code === "P2003" || code === "P2034") {
      return playgroundJson({ message: "That workspace change conflicted with another record. Refresh and try again." }, 409);
    }
    return playgroundJson({ message: "Could not load the workspace. Try again shortly." }, 503);
  }
}

export async function workspaceResourceResponse(request: Request,
  operation: (tx: WorkspaceTransaction, access: WorkspaceAccess, input: Record<string, unknown>) => Promise<unknown>, success = 200) {
  return workspaceResponse(request, async (user) => {
    const selected = request.headers.get(workspaceHeader);
    const reading = request.method === "GET" || request.method === "HEAD";
    const input = reading ? {} : await workspaceInput(request);
    return inWorkspace(selected === null ? user.id : idOf(selected), user.id,
      reading ? "view" : "edit", (tx, access) => operation(tx, access, input));
  }, success);
}

export async function workspaceInput(request: Request) {
  const input = await readJson(request, WORKSPACE_BODY_LIMIT);
  if (!input.ok) throw playgroundJson({ message: input.status === 413 ? "The workspace configuration is too large." : input.message }, input.status);
  return object(input.value);
}
