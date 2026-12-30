/** Purpose: Validates and saves selected OpenAPI operations in one scoped database transaction. */

import { workspaceResponse } from "@/features/workspace/workspace-route";
import { idOf, nameOf, object, savedDraft, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceHeader } from "@/features/workspace/team-data";
import { importOperations } from "@/lib/imports/openApiMapping";
import { importedRequestValues } from "@/lib/imports/imported-request-values";
import { MAX_OPENAPI_BYTES } from "@/lib/imports/openApiParser";
import { jsonResponse, readJson } from "@/lib/http";
import { collectionScope } from "@/services/collection.service";
import { createSavedRequest } from "@/services/endpoint.service";
import { projectScope } from "@/services/project.service";
import { inWorkspace, workspaceNotFound } from "@/services/workspace-access";

export function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const input = await readJson(request, MAX_OPENAPI_BYTES * 6 + 8192);
    if (!input.ok) throw jsonResponse({ message: input.message }, input.status);
    const { source, format, selected, projectId: project, collectionId: folder } = object(input.value);
    if (typeof source !== "string" || (format !== "json" && format !== "yaml")) throw new WorkspaceInputError("Supply a JSON or YAML OpenAPI specification.");
    if (new TextEncoder().encode(source).length > MAX_OPENAPI_BYTES) throw jsonResponse({ message: "OpenAPI files are limited to 128 KiB." }, 413);
    if (!Array.isArray(selected) || !selected.length || selected.length > 100) throw new WorkspaceInputError("Select between 1 and 100 operations.");
    let operations;
    try { operations = importOperations(source, format, true); }
    catch (error) { throw new WorkspaceInputError(error instanceof Error ? error.message : "Invalid OpenAPI document."); }
    const used = new Set<number>();
    const entries = selected.map((entry) => {
      const { index, serverIndex } = object(entry);
      if (typeof index !== "number" || !Number.isInteger(index) || used.has(index) || !operations[index] ||
          typeof serverIndex !== "number" || !Number.isInteger(serverIndex) || serverIndex < 0) throw new WorkspaceInputError("Select valid operations and documented servers.");
      used.add(index);
      const operation = operations[index];
      const server = operation.servers[serverIndex] ?? (serverIndex === 0 && !operation.servers.length ? "" : undefined);
      if (server === undefined) throw new WorkspaceInputError("Choose a documented server for every selected operation.");
      const { url, headers, queries, bodyText, advanced } = importedRequestValues(operation, server);
      const draft = savedDraft({ method: operation.method, url, config: { headers, queries, bodyText, advanced, auth: { type: "none" } } });
      const inventory = { kind: "OpenAPI", key: operation.method + " " + operation.path,
        success: operation.successStatus, invalid: operation.invalidStatus,
        fields: operation.fields.slice(0, 24).map(({ field, expectedType, ...rules }) => ({ name: field, type: expectedType, ...rules })) };
      return { name: nameOf(`${operation.method} ${operation.path}`.slice(0, 100)), draft, inventory };
    });
    const projectId = idOf(project);
    const collectionId = folder === null ? null : idOf(folder);
    const workspaceId = idOf(request.headers.get(workspaceHeader) ?? user.id);
    return inWorkspace(workspaceId, user.id, "edit", async (tx, access) => {
      if (!await tx.project.findUnique({ where: projectScope(workspaceId, projectId), select: { id: true } })) throw workspaceNotFound();
      if (collectionId && !await tx.collection.findUnique({ where: collectionScope(workspaceId, projectId, collectionId), select: { id: true } })) throw workspaceNotFound();
      const names = new Set((await tx.savedRequest.findMany({ where: { projectId, collectionId }, select: { name: true } })).map(({ name }) => name.toLowerCase()));
      const requests = [];
      for (const entry of entries) {
        let name = entry.name;
        for (let index = 2; names.has(name.toLowerCase()); index++) {
          const suffix = ` (${index})`;
          name = entry.name.slice(0, 100 - suffix.length) + suffix;
        }
        names.add(name.toLowerCase());
        const saved = await createSavedRequest(tx, access, projectId, collectionId, name, entry.draft);
        await tx.savedRequest.update({ where: { id: saved.id, projectId },
          data: { config: JSON.parse(JSON.stringify({ ...entry.draft.config, inventory: entry.inventory })) } });
        requests.push({ ...saved, name });
      }
      return { requests };
    });
  }, 201);
}
