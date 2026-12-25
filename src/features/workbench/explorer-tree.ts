/** Purpose: Resolves Explorer visibility, selection ranges and resource paths. */

export type ExplorerResourceRef = { kind: "folder" | "request"; id: string };
export type ExplorerDraft = { name: string; method: string | null; url?: string; incomplete?: boolean; pending?: boolean; importOrder?: number };
export type ExplorerRequest = { id: string; draft: ExplorerDraft };
export type ExplorerFolder<T extends ExplorerRequest> = { id: string; name: string; pending?: boolean; importOrder?: number; children?: ExplorerFolder<T>[]; requests: T[] };
export type ExplorerProject<T extends ExplorerRequest> = { id: string; name: string; requests?: T[]; folders: ExplorerFolder<T>[] };

type CountedFolder = { requests: readonly unknown[]; children?: readonly CountedFolder[] };

export function countExplorerResources(folders: readonly CountedFolder[], rootRequests = 0) {
  let folderCount = folders.length;
  let requestCount = rootRequests;
  for (const folder of folders) {
    const nested = countExplorerResources(folder.children ?? [], folder.requests.length);
    folderCount += nested.folders;
    requestCount += nested.requests;
  }
  return { folders: folderCount, requests: requestCount };
}

export type ExplorerRow<T extends ExplorerRequest> = { depth: number; parentId: string | null } &
  ({ kind: "folder"; id: string; item: ExplorerFolder<T> } | { kind: "request"; id: string; item: T });

export function visibleExplorerRows<T extends ExplorerRequest>(project: ExplorerProject<T>, query: string, isOpen: (id: string) => boolean) {
  function requests(items: T[], depth: number, parentId: string | null): ExplorerRow<T>[] {
    return items.filter(({ draft }) => !query ||
      `${draft.name} ${draft.method ?? ""} ${draft.url ?? ""}`.toLowerCase().includes(query))
      .map((item) => ({ kind: "request", id: item.id, depth, parentId, item }));
  }
  function siblings(items: ExplorerFolder<T>[], leaves: T[], depth: number, parentId: string | null): ExplorerRow<T>[] {
    const blocks = items.map((item) => {
      const open = isOpen(item.id);
      const contents = open || query ? siblings(item.children ?? [], item.requests, depth + 1, item.id) : [];
      const rows: ExplorerRow<T>[] = query && !item.name.toLowerCase().includes(query) && !contents.length ? []
        : [{ kind: "folder", id: item.id, depth, parentId, item }, ...(open ? contents : [])];
      return { order: item.importOrder ?? -1, rows };
    });
    for (const row of requests(leaves, depth, parentId)) {
      if (row.kind === "request") blocks.push({ order: row.item.draft.importOrder ?? -1, rows: [row] });
    }
    return blocks.sort((a, b) => a.order - b.order).flatMap(({ rows }) => rows);
  }
  return isOpen(project.id) ? siblings(project.folders, project.requests ?? [], 1, null) : [];
}

export function explorerSelection(
  ordered: ExplorerResourceRef[], selected: ExplorerResourceRef[], resource: ExplorerResourceRef,
  mode: "single" | "toggle" | "range", anchor?: string,
) {
  if (mode === "toggle") return selected.some(({ id }) => id === resource.id)
    ? selected.filter(({ id }) => id !== resource.id) : [...selected, resource];
  if (mode === "range") {
    const start = ordered.findIndex(({ id }) => id === anchor);
    const end = ordered.findIndex(({ id }) => id === resource.id);
    if (start >= 0 && end >= 0) return ordered.slice(Math.min(start, end), Math.max(start, end) + 1);
  }
  return [resource];
}

export function explorerFolderPath<T extends { id: string; children: T[] }>(folders: T[], id?: string | null): T[] {
  if (!id) return [];
  for (const folder of folders) {
    if (folder.id === id) return [folder];
    const childPath = explorerFolderPath(folder.children, id);
    if (childPath.length) return [folder, ...childPath];
  }
  return [];
}

/** Resolve a toolbar destination from visible, authorized selection, never from an unrelated tab. */
export function explorerCreationDestination<T extends ExplorerRequest>(rows: ExplorerRow<T>[], selection: ExplorerResourceRef[], focusedId?: string): string | undefined {
  const selected = new Set(selection.map(({ id }) => id));
  const focused = focusedId && selected.has(focusedId) ? focusedId : selection.at(-1)?.id;
  const row = rows.find(({ id }) => id === focused);
  if (!row || (row.kind === "folder" ? row.item.pending : row.item.draft.pending)) return undefined;
  return row.kind === "folder" ? row.id : row.parentId ?? undefined;
}
