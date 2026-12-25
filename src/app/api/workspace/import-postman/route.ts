/** Purpose: Previews and commits local Postman exports with workspace access and bounded JSON input. */

import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf, object, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceResponse } from "@/features/workspace/workspace-route";
import { jsonResponse, readJson } from "@/lib/http";
import { MAX_POSTMAN_BYTES, parsePostman, postmanPreview } from "@/lib/imports/postman-source";
import { environmentSecretStorageAvailable } from "@/lib/security/environment-secrets";
import { reserveImportAttempt } from "@/lib/security/rateLimiter";
import { importPostman, previewDestination } from "@/services/postman-import";
import { inWorkspace } from "@/services/workspace-access";

export function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const limit = reserveImportAttempt(user.id);
    if (!limit.allowed) throw jsonResponse({ message: "Too many import attempts. Wait briefly and try again." }, 429, { "Retry-After": String(limit.retryAfter) });
    const body = await readJson(request, MAX_POSTMAN_BYTES * 6 + 8192);
    if (!body.ok) throw jsonResponse({ message: body.message }, body.status);
    const input = object(body.value);
    const { source, action } = input;
    if (typeof source !== "string" || (action !== "preview" && action !== "import")) throw new WorkspaceInputError("Choose a Postman import action and supply a JSON export.");
    const workspace = idOf(request.headers.get(workspaceHeader) ?? user.id);
    const project = idOf(input.projectId);
    return inWorkspace(workspace, user.id, action === "import" ? "edit" : "view", async (tx, access) => {
      const document = parsePostman(source);
      if (action === "import") return importPostman(tx, access, project, document, input);
      return { document: postmanPreview(document), secretsAvailable: environmentSecretStorageAvailable(),
        ...await previewDestination(tx, access, project, optionalId(input.environmentId)) };
    });
  });
}
