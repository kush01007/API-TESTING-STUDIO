/** Purpose: Shares one scoped project list between the Projects page and Explorer. */

import { useEffect, useRef, useState } from "react";
import { teamRequest, WorkspaceRequestError } from "./team-client";
import type { CollectionSummary, ProjectSummary, RequestSummary } from "./workspace-data";
import type { WorkspaceRole } from "./team-data";

export function useProjectCatalog(workspaceId?: string, enabled = true) {
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const desiredRevision = useRef(0);
  const activeScope = useRef(workspaceId);
  const [data, setData] = useState<{ scope?: string; projects: ProjectSummary[] | null; error: string; revision: number; role?: WorkspaceRole; denied?: boolean }>({
    scope: workspaceId, projects: null, error: "", revision: -1,
  });
  useEffect(() => {
    activeScope.current = workspaceId;
    if (!enabled) return;
    const controller = new AbortController();
    const read = ++generation.current;
    const accepted = () => !controller.signal.aborted && read === generation.current;
    teamRequest<{ projects: ProjectSummary[]; role?: WorkspaceRole }>("projects", "GET", undefined, controller.signal, workspaceId)
      .then(({ projects, role }) => {
        if (accepted()) setData((previous) => accepted() ? { scope: workspaceId,
          projects: retainPending(projects, previous.scope === workspaceId ? previous.projects : null), error: "", revision, role } : previous);
      })
      .catch((problem: unknown) => {
        if (!accepted()) return;
        const lostAccess = problem instanceof WorkspaceRequestError && [401, 403, 404].includes(problem.status);
        setData((previous) => accepted() ? ({
          scope: workspaceId, projects: lostAccess || previous.scope !== workspaceId ? null : previous.projects, revision, denied: lostAccess,
          error: problem instanceof Error ? problem.message : "Could not load projects.",
        }) : previous);
      });
    return () => controller.abort();
  }, [workspaceId, revision, enabled]);
  function rememberRequest(projectId: string, collectionId: string | null, request: RequestSummary, replacesId?: string) {
    setData((current) => current.scope !== workspaceId ? current : ({ ...current, projects: current.projects?.map((project) => project.id !== projectId ? project : {
      ...project,
      ...(collectionId === null ? { requests: [...project.requests.filter(({ id }) => id !== request.id && id !== replacesId), request] } : {}),
      collections: collectionId === null ? project.collections : updateFolder(project.collections, collectionId, request, replacesId),
    }) ?? null }));
  }
  function forgetRequest(projectId: string, collectionId: string | null, requestId: string) {
    setData((current) => current.scope !== workspaceId ? current : ({ ...current, projects: current.projects?.map((project) => project.id !== projectId ? project : {
      ...project,
      ...(collectionId === null ? { requests: project.requests.filter(({ id }) => id !== requestId) } : {}),
      collections: collectionId === null ? project.collections : updateFolder(project.collections, collectionId, undefined, undefined, requestId),
    }) ?? null }));
  }
  function rememberCollection(projectId: string, collection: CollectionSummary, replacesId?: string) {
    setData((current) => current.scope !== workspaceId ? current : ({ ...current, projects: current.projects?.map((project) => project.id !== projectId ? project : {
      ...project, collections: upsertCollection(replacesId ? removeCollection(project.collections, replacesId) : project.collections, collection),
    }) ?? null }));
  }
  function forgetCollection(projectId: string, collectionId: string) {
    setData((current) => current.scope !== workspaceId ? current : ({ ...current, projects: current.projects?.map((project) => project.id !== projectId ? project : {
      ...project, collections: removeCollection(project.collections, collectionId),
    }) ?? null }));
  }
  function replaceProjects(projects: ProjectSummary[]) {
    if (activeScope.current !== workspaceId) return;
    // A catalog read started before this server mutation must not overwrite it.
    generation.current++;
    const settled = desiredRevision.current;
    setData((current) => current.scope !== workspaceId ? current : { ...current, projects, error: "", revision: settled });
  }
  function relocateRequest(projectId: string, requestId: string, destinationId: string | null) {
    setData((current) => current.scope !== workspaceId ? current : { ...current, projects: current.projects?.map((project) =>
      project.id === projectId ? moveCatalogResources(project, [{ kind: "request", id: requestId }], destinationId) : project) ?? null });
  }
  const matchingScope = data.scope === workspaceId;
  function refresh() {
    if (activeScope.current !== workspaceId) return;
    generation.current++;
    setRevision(++desiredRevision.current);
  }
  return { revision: matchingScope ? data.revision : -1, rememberRequest, forgetRequest, rememberCollection, forgetCollection, replaceProjects, relocateRequest,
    projects: matchingScope ? data.projects : null, error: matchingScope ? data.error : "",
    role: matchingScope ? data.role : undefined, denied: matchingScope && data.denied,
    pending: enabled && (!matchingScope || data.revision !== revision), refresh };
}

function retainPending(next: ProjectSummary[], previous: ProjectSummary[] | null): ProjectSummary[] {
  if (!previous) return next;
  return next.map((project) => {
    const old = previous.find(({ id }) => id === project.id);
    if (!old) return project;
    const requests = [...project.requests, ...old.requests.filter(({ id, pending }) => pending && !project.requests.some((item) => item.id === id))];
    return { ...project, requests, collections: retainPendingFolders(project.collections, old.collections) };
  });
}

function retainPendingFolders(next: CollectionSummary[], previous: CollectionSummary[]): CollectionSummary[] {
  const merged = next.map((folder) => {
    const old = previous.find(({ id }) => id === folder.id);
    if (!old) return folder;
    const requests = [...folder.requests, ...old.requests.filter(({ id, pending }) => pending && !folder.requests.some((item) => item.id === id))];
    return { ...folder, requests, children: retainPendingFolders(folder.children, old.children) };
  });
  return [...merged, ...previous.filter(({ id, pending }) => pending && !next.some((item) => item.id === id))];
}

function updateFolder(folders: ProjectSummary["collections"], collectionId: string, request?: RequestSummary,
  replacesId?: string, removeId?: string): ProjectSummary["collections"] {
  return folders.map((folder) => folder.id === collectionId ? {
    ...folder, requests: removeId ? folder.requests.filter(({ id }) => id !== removeId)
      : [...folder.requests.filter(({ id }) => id !== request?.id && id !== replacesId), request!],
  } : { ...folder, children: updateFolder(folder.children, collectionId, request, replacesId, removeId) });
}

function upsertCollection(folders: CollectionSummary[], collection: CollectionSummary): CollectionSummary[] {
  const current = folders.find(({ id }) => id === collection.id);
  if (current) return folders.map((folder) => folder.id === collection.id ? { ...folder, ...collection,
    children: collection.children.length ? collection.children : folder.children,
    requests: collection.requests.length ? collection.requests : folder.requests } : folder);
  const parentIndex = folders.findIndex(({ id }) => id === collection.parentCollectionId);
  if (parentIndex >= 0) return folders.map((folder, index) => index === parentIndex
    ? { ...folder, children: [...folder.children, collection] } : folder);
  if (collection.parentCollectionId === null) return [...folders, collection];
  for (let index = 0; index < folders.length; index++) {
    const children = upsertCollection(folders[index].children, collection);
    if (children !== folders[index].children) return folders.map((folder, item) => item === index ? { ...folder, children } : folder);
  }
  return folders;
}

function removeCollection(folders: CollectionSummary[], collectionId: string): CollectionSummary[] {
  return folders.filter(({ id }) => id !== collectionId).map((folder) => ({ ...folder, children: removeCollection(folder.children, collectionId) }));
}

export type ProjectCatalog = ReturnType<typeof useProjectCatalog>;

/** Show disabled placeholders until the server assigns IDs and resolves name collisions. */
export function previewCopies(project: ProjectSummary, resources: { kind: "folder" | "request"; id: string }[],
  operation: "copy" | "duplicate", destinationId: string | null): ProjectSummary {
  const selected = new Set(resources.map(({ kind, id }) => kind + ":" + id));
  const copies: CollectionSummary[] = [];
  const requests: { parentId: string | null; row: RequestSummary }[] = [];
  function collect(folders: CollectionSummary[], rows: RequestSummary[], parentId: string | null) {
    const target = operation === "duplicate" ? parentId : destinationId;
    for (const row of rows) {
      if (selected.has("request:" + row.id)) requests.push({ parentId: target,
        row: { ...row, id: crypto.randomUUID(), name: row.name.slice(0, 93) + " (copy)", pending: true } });
    }
    for (const folder of folders) {
      if (selected.has("folder:" + folder.id)) {
        copies.push({ id: crypto.randomUUID(), name: folder.name.slice(0, 93) + " (copy)",
          parentCollectionId: target, children: [], requests: [], pending: true });
      } else collect(folder.children, folder.requests, folder.id);
    }
  }
  collect(project.collections, project.requests, null);
  let collections = project.collections;
  const root = [...project.requests];
  for (const copy of copies) collections = upsertCollection(collections, copy);
  for (const { parentId, row } of requests) {
    if (parentId) collections = updateFolder(collections, parentId, row);
    else root.push(row);
  }
  return { ...project, requests: root, collections };
}

/** Moves existing catalog rows in memory while the authorized server operation is pending. */
export function moveCatalogResources(project: ProjectSummary, resources: { kind: "folder" | "request"; id: string }[], destinationId: string | null): ProjectSummary {
  const folderIds = new Set(resources.filter(({ kind }) => kind === "folder").map(({ id }) => id));
  const parents = new Map<string, string | null>();
  const collectParents = (folders: CollectionSummary[]) => folders.forEach((folder) => { parents.set(folder.id, folder.parentCollectionId); collectParents(folder.children); });
  collectParents(project.collections);
  if (destinationId !== null && !parents.has(destinationId)) return project;
  let target = destinationId;
  while (target) {
    if (folderIds.has(target)) return project;
    target = parents.get(target) ?? null;
  }
  const selectedFolders = new Set([...folderIds].filter((id) => {
    let parent = parents.get(id) ?? null;
    while (parent) { if (folderIds.has(parent)) return false; parent = parents.get(parent) ?? null; }
    return true;
  }));
  const selectedRequests = new Set(resources.filter(({ kind }) => kind === "request").map(({ id }) => id));
  const movingFolders: CollectionSummary[] = [];
  const movingRequests: RequestSummary[] = [];
  const containsMovingFolder = (id: string) => selectedFolders.has(id);
  const prune = (folders: CollectionSummary[]): CollectionSummary[] => folders.flatMap((folder) => {
    if (containsMovingFolder(folder.id)) { movingFolders.push(folder); return []; }
    const requests = folder.requests.filter((request) => {
      if (!selectedRequests.has(request.id)) return true;
      movingRequests.push(request); return false;
    });
    return [{ ...folder, requests, children: prune(folder.children) }];
  });
  const rootRequests = project.requests.filter((request) => {
    if (!selectedRequests.has(request.id)) return true;
    movingRequests.push(request); return false;
  });
  const collections = prune(project.collections);
  const insertFolder = (items: CollectionSummary[], folder: CollectionSummary): CollectionSummary[] => {
    if (destinationId === null) return [...items, { ...folder, parentCollectionId: null }].sort((a, b) => a.name.localeCompare(b.name));
    return items.map((item) => item.id === destinationId
      ? { ...item, children: [...item.children, { ...folder, parentCollectionId: destinationId }].sort((a, b) => a.name.localeCompare(b.name)) }
      : { ...item, children: insertFolder(item.children, folder) });
  };
  const insertRequest = (items: CollectionSummary[], request: RequestSummary): CollectionSummary[] => items.map((item) => item.id === destinationId
    ? { ...item, requests: [...item.requests, request].sort((a, b) => a.name.localeCompare(b.name)) }
    : { ...item, children: insertRequest(item.children, request) });
  let nextCollections = collections;
  for (const folder of movingFolders) nextCollections = insertFolder(nextCollections, folder);
  const nextRequests = destinationId === null ? [...rootRequests, ...movingRequests] : rootRequests;
  if (destinationId) for (const request of movingRequests) nextCollections = insertRequest(nextCollections, request);
  return { ...project, requests: nextRequests.sort((a, b) => a.name.localeCompare(b.name)), collections: nextCollections };
}
