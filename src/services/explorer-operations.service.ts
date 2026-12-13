/** Purpose: Applies authorized, atomic Explorer moves, copies, and deletes. */

import { Prisma, type SavedRequest as DbSavedRequest } from "@/generated/prisma/client";
import { savedDraft, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { collectionScope } from "./collection.service";
import { projectScope } from "./project.service";
import { recordWorkspaceActivity, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

export type ExplorerResource = { kind: "folder" | "request"; id: string };
export type ExplorerOperation = "move" | "copy" | "duplicate" | "delete";

function requestWhere(workspaceId: string, projectId: string, requestId: string) {
  return { id: requestId, projectId, project: projectScope(workspaceId, projectId) };
}

function uniqueName(name: string, occupied: Set<string>) {
  const base = `${name.slice(0, 93)} (copy)`;
  let candidate = base;
  let suffix = 2;
  while (occupied.has(candidate.toLocaleLowerCase())) {
    const tail = ` (copy ${suffix++})`;
    candidate = `${name.slice(0, 100 - tail.length)}${tail}`;
  }
  occupied.add(candidate.toLocaleLowerCase());
  return candidate;
}

function withoutNestedFolders(resources: ExplorerResource[], parents: Map<string, string | null>) {
  const selectedFolders = new Set(resources.filter((item) => item.kind === "folder").map(({ id }) => id));
  return resources.filter((item) => {
    if (item.kind !== "folder") return true;
    let parent = parents.get(item.id) ?? null;
    while (parent) {
      if (selectedFolders.has(parent)) return false;
      parent = parents.get(parent) ?? null;
    }
    return true;
  });
}

/** All-or-none operation under the workspace mutation lock. */
export async function operateExplorerResources(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string,
  operation: ExplorerOperation, inputResources: ExplorerResource[], destinationId: string | null) {
  if (!inputResources.length || inputResources.length > 100) throw new WorkspaceInputError("Select between 1 and 100 resources.");
  await tx.project.findUniqueOrThrow({ where: projectScope(access.id, projectId), select: { id: true } });

  const folders = await tx.collection.findMany({ where: { projectId, project: projectScope(access.id, projectId) }, select: { id: true, name: true, parentCollectionId: true } });
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const parents = new Map(folders.map(({ id, parentCollectionId }) => [id, parentCollectionId]));
  let resources = withoutNestedFolders(inputResources, parents);
  if (new Set(resources.map(({ kind, id }) => `${kind}:${id}`)).size !== resources.length) throw new WorkspaceInputError("A resource is selected more than once.");
  if (destinationId) await tx.collection.findUniqueOrThrow({ where: collectionScope(access.id, projectId, destinationId), select: { id: true } });

  const requests = new Map<string, DbSavedRequest>();
  for (const item of resources.filter(({ kind }) => kind === "request")) {
    const request = await tx.savedRequest.findUniqueOrThrow({ where: requestWhere(access.id, projectId, item.id) });
    requests.set(item.id, request);
  }
  for (const item of resources.filter(({ kind }) => kind === "folder")) {
    if (!folderById.has(item.id)) throw new WorkspaceInputError("A selected folder is no longer available.");
  }
  const selectedFolders = new Set(resources.filter(({ kind }) => kind === "folder").map(({ id }) => id));
  resources = resources.filter((item) => {
    if (item.kind === "folder") return true;
    let parent = requests.get(item.id)?.collectionId ?? null;
    while (parent) {
      if (selectedFolders.has(parent)) return false;
      parent = parents.get(parent) ?? null;
    }
    return true;
  });

  if (operation === "delete") {
    const removedRequests: string[] = [];
    const removedFolders: string[] = [];
    for (const item of resources) {
      if (item.kind === "request") {
        await tx.savedRequest.delete({ where: requestWhere(access.id, projectId, item.id) });
        removedRequests.push(item.id);
      } else {
        const descendants = new Set([item.id]);
        for (const folder of folders) {
          let parent = folder.parentCollectionId;
          while (parent) {
            if (descendants.has(parent)) { descendants.add(folder.id); break; }
            parent = parents.get(parent) ?? null;
          }
        }
        removedFolders.push(...descendants);
        removedRequests.push(...(await tx.savedRequest.findMany({ where: { projectId, collectionId: { in: [...descendants] } }, select: { id: true } })).map(({ id }) => id));
        await tx.collection.delete({ where: collectionScope(access.id, projectId, item.id) });
      }
    }
    for (const id of removedFolders) await recordWorkspaceActivity(tx, access, "deleted", "collection", id);
    for (const id of removedRequests) await recordWorkspaceActivity(tx, access, "deleted", "saved request", id);
    return { operation, resources: [], removedRequests, removedFolders };
  }

  if (operation === "move") {
    const movingFolders = new Set(resources.filter(({ kind }) => kind === "folder").map(({ id }) => id));
    let ancestor = destinationId;
    while (ancestor) {
      if (movingFolders.has(ancestor)) throw new WorkspaceInputError("A folder cannot be moved into itself or one of its descendants.");
      ancestor = parents.get(ancestor) ?? null;
    }
    const folderNames = new Set(folders.filter(({ parentCollectionId, id }) => parentCollectionId === destinationId && !movingFolders.has(id))
      .map(({ name }) => name.toLocaleLowerCase()));
    const requestRows = await tx.savedRequest.findMany({ where: { projectId, collectionId: destinationId }, select: { name: true, id: true } });
    const requestNames = new Set(requestRows.filter(({ id }) => !resources.some((item) => item.kind === "request" && item.id === id)).map(({ name }) => name.toLocaleLowerCase()));
    for (const item of resources) {
      const name = item.kind === "folder" ? folderById.get(item.id)!.name : requests.get(item.id)!.name;
      const names = item.kind === "folder" ? folderNames : requestNames;
      if (names.has(name.toLocaleLowerCase())) throw new WorkspaceInputError(`“${name}” already exists in the destination.`);
      names.add(name.toLocaleLowerCase());
    }
    const moved: { kind: string; sourceId: string; id: string; name: string }[] = [];
    for (const item of resources) {
      const name = item.kind === "folder" ? folderById.get(item.id)!.name : requests.get(item.id)!.name;
      if (item.kind === "folder") await tx.collection.update({ where: collectionScope(access.id, projectId, item.id), data: { parentCollectionId: destinationId } });
      else await tx.savedRequest.update({ where: requestWhere(access.id, projectId, item.id),
        // Relocation does not change the saved content revision.
        data: { collectionId: destinationId, updatedAt: requests.get(item.id)!.updatedAt } });
      await recordWorkspaceActivity(tx, access, "updated", item.kind === "folder" ? "collection" : "saved request", item.id);
      moved.push({ kind: item.kind, sourceId: item.id, id: item.id, name });
    }
    return { operation, resources: moved, removedRequests: [], removedFolders: [] };
  }

  const created: { kind: string; sourceId: string; id: string; name: string; parentId: string | null }[] = [];
  const folderNames = new Map<string | null, Set<string>>();
  const requestNames = new Map<string | null, Set<string>>();
  function namesFor(map: Map<string | null, Set<string>>, parentId: string | null) {
    let names = map.get(parentId);
    if (!names) {
      names = new Set<string>();
      map.set(parentId, names);
    }
    return names;
  }
  for (const folder of folders) namesFor(folderNames, folder.parentCollectionId).add(folder.name.toLocaleLowerCase());
  for (const row of await tx.savedRequest.findMany({ where: { projectId }, select: { name: true, collectionId: true } })) {
    namesFor(requestNames, row.collectionId).add(row.name.toLocaleLowerCase());
  }
  async function copyRequest(source: DbSavedRequest, parentId: string | null) {
    const name = uniqueName(source.name, namesFor(requestNames, parentId));
    const draft = source.method === null ? undefined : savedDraft(source);
    const copy = await tx.savedRequest.create({ data: { name, projectId, collectionId: parentId, ...(draft ? draft : { method: null, url: null, timeoutMs: null, config: Prisma.DbNull }) }, select: { id: true } });
    await recordWorkspaceActivity(tx, access, "created", "saved request", copy.id);
    created.push({ kind: "request", sourceId: source.id, id: copy.id, name, parentId });
  }
  async function copyFolder(sourceId: string, parentId: string | null) {
    const source = folderById.get(sourceId);
    if (!source) throw new WorkspaceInputError("A selected folder is no longer available.");
    const name = uniqueName(source.name, namesFor(folderNames, parentId));
    const copy = await tx.collection.create({ data: { name, projectId, parentCollectionId: parentId }, select: { id: true } });
    await recordWorkspaceActivity(tx, access, "created", "collection", copy.id);
    created.push({ kind: "folder", sourceId, id: copy.id, name, parentId });
    for (const request of await tx.savedRequest.findMany({ where: { projectId, collectionId: sourceId } })) await copyRequest(request, copy.id);
    for (const child of folders.filter(({ parentCollectionId }) => parentCollectionId === sourceId)) await copyFolder(child.id, copy.id);
  }
  for (const item of resources) {
    if (item.kind === "folder") {
      const parent = operation === "duplicate" ? parents.get(item.id) ?? null : destinationId;
      await copyFolder(item.id, parent);
    } else {
      const source = requests.get(item.id)!;
      await copyRequest(source, operation === "duplicate" ? source.collectionId : destinationId);
    }
  }
  return { operation, resources: created, removedRequests: [], removedFolders: [] };
}
