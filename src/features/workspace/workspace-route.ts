/** Purpose: Gates workspace persistence and translates expected errors into safe HTTP responses. */

import { playgroundJson, readPlaygroundJson } from "@/features/playground/playground-server";
import { WORKSPACE_BODY_LIMIT, WorkspaceInputError, object } from "./workspace-data";

type Operation = () => Promise<unknown>;

export async function workspaceResponse(request: Request, operation: Operation, success = 200): Promise<Response> {
  if (process.env.NODE_ENV !== "development" || process.env.WORKSPACE_PERSISTENCE_ENABLED !== "true") {
    return playgroundJson({ message: "Persistent workspace is disabled. Enable it in local development to save requests." }, 404);
  }

  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  // Next can use the listening address for Request.url even when the browser opened localhost.
  const host = request.headers.get("host") ?? url.host;
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host) ||
      (origin !== null && origin !== `${url.protocol}//${host.toLowerCase()}`) ||
      (fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none")) {
    return playgroundJson({ message: "Workspace persistence requires a loopback, same-origin request." }, 403);
  }
  if (!process.env.DATABASE_URL?.trim()) {
    return playgroundJson({ message: "Configure DATABASE_URL and run the workspace migrations to connect the database." }, 503);
  }
  try {
    return playgroundJson(await operation(), success);
  } catch (error) {
    if (error instanceof Response) return error;
    if (error instanceof WorkspaceInputError) return playgroundJson({ message: error.message }, 400);
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === "P2025" || code === "P2018") return playgroundJson({ message: "The workspace resource was not found." }, 404);
    if (code === "P2002" || code === "P2003" || code === "P2034") {
      return playgroundJson({ message: "That workspace change conflicted with another record. Refresh and try again." }, 409);
    }
    return playgroundJson({ message: "The workspace database is unavailable. Check your connection and migrations." }, 503);
  }
}

export async function workspaceInput(request: Request) {
  const input = await readPlaygroundJson(request, WORKSPACE_BODY_LIMIT);
  if (!input.ok) throw playgroundJson({ message: input.status === 413 ? "The workspace configuration is too large." : input.message }, input.status);
  return object(input.value);
}
