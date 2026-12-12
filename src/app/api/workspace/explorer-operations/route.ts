/** Purpose: Exposes atomic, project-scoped Explorer resource operations. */

import { idOf, optionalId, object, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceResourceResponse } from "@/features/workspace/workspace-route";
import { listProjects } from "@/services/project.service";
import { operateExplorerResources, type ExplorerResource } from "@/services/explorer-operations.service";

export async function POST(request: Request) {
  return workspaceResourceResponse(request, async (tx, access, input) => {
    const projectId = idOf(input.projectId);
    const operation = input.operation;
    if (operation !== "move" && operation !== "copy" && operation !== "duplicate" && operation !== "delete") throw new WorkspaceInputError("Choose a supported Explorer operation.");
    const destinationId = optionalId(input.destinationId);
    if (operation === "duplicate" && destinationId) throw new WorkspaceInputError("Duplicate creates a copy beside the original resource.");
    if (!Array.isArray(input.resources)) throw new WorkspaceInputError("Select one or more Explorer resources.");
    const resources: ExplorerResource[] = input.resources.map((value) => {
      const item = object(value);
      if (item.kind !== "folder" && item.kind !== "request") throw new WorkspaceInputError("Choose a folder or request.");
      return { kind: item.kind, id: idOf(item.id) };
    });
    const result = await operateExplorerResources(tx, access, projectId, operation, resources, destinationId);
    return { ...result, projects: await listProjects(tx, access.id) };
  });
}
