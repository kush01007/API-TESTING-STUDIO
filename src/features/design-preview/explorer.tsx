/** Purpose: Provides the searchable resource tree and open request tabs. */

import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { ChevronDown, ChevronRight, FilePlus, FileText, Folder, FolderOpen, FolderPlus, Folders, Plus, X } from "lucide-react";
import { Button, MethodTag } from "@/features/playground/workspace-controls";
import { ActionMenu, type MenuAction } from "@/features/workbench/action-menu";
import { OverflowLabel } from "@/features/playground/workspace-tooltip";
import { ActionButton, Blank, InlineName, SearchField, SearchMatch, type NameEditor, type NameInput } from "@/features/workbench/controls";

type ExplorerDraft = { name: string; method: string | null; url?: string; incomplete?: boolean; pending?: boolean };
type ExplorerRequest = { id: string; draft: ExplorerDraft };
type ExplorerFolder<T extends ExplorerRequest> = { id: string; name: string; parentCollectionId?: string | null; pending?: boolean; children?: ExplorerFolder<T>[]; requests: T[] };
type ExplorerProject<T extends ExplorerRequest> = { id: string; name: string; requests?: T[]; folders: ExplorerFolder<T>[] };
export type ExplorerResourceRef = { kind: "folder" | "request"; id: string };

export type ExplorerNaming =
  | { kind: "new-folder"; parentCollectionId?: string }
  | { kind: "new-request"; folderId?: string }
  | { kind: "rename-folder" | "rename-request"; id: string };

export function Explorer<T extends ExplorerRequest>({ canEdit = true, project, active, selectionVersion = 0, selectedFolder, search, setSearch, collapsed, toggle, clickRequest, requestActions, folderActions, projectActions, projectName, renameProject, explorerActions, startNaming, naming, nameInput, commit, cancel, resourceActions = () => [], rootActions = [], onResourceOperation, onClipboardAction }: {
  canEdit?: boolean; project?: ExplorerProject<T>; active?: string; selectionVersion?: number; selectedFolder?: string; search: string; setSearch: (text: string) => void;
  collapsed: Set<string>; toggle: (id: string) => void; clickRequest: (id: string) => void;
  requestActions: (request: T, folder?: ExplorerFolder<T>) => MenuAction[];
  folderActions: (folder: ExplorerFolder<T>) => MenuAction[];
  projectActions: MenuAction[]; projectName: NameEditor | null; renameProject: () => void; explorerActions: MenuAction[];
  startNaming: (edit: ExplorerNaming) => void; naming: ExplorerNaming | null; nameInput: NameInput;
  commit: (name: string) => void; cancel: (restoreFocus: boolean) => void;
  resourceActions?: (resources: ExplorerResourceRef[], destinationId: string | null) => MenuAction[];
  rootActions?: MenuAction[];
  onResourceOperation?: (operation: "move", resources: ExplorerResourceRef[], destinationId: string | null) => void;
  onClipboardAction?: (operation: "cut" | "copy" | "paste", resources: ExplorerResourceRef[], destinationId: string | null) => void;
}) {
  const normalized = search.trim().toLowerCase();
  const [filterState, setFilterState] = useState({ query: "", closed: new Set<string>() });
  const [selectionState, setSelectionState] = useState<{ projectId?: string; version: number; query: string; resources: ExplorerResourceRef[] }>({ projectId: project?.id, version: selectionVersion, query: normalized, resources: [] });
  const selection = selectionState.projectId === project?.id && selectionState.version === selectionVersion && selectionState.query === normalized
    ? selectionState.resources : active ? [{ kind: "request" as const, id: active }] : [];
  const rangeAnchor = useRef<{ id: string; projectId?: string; version: number; query: string } | undefined>(undefined);
  const contextTrigger = useRef<HTMLDivElement>(null);
  function isOpen(id: string) {
    return normalized ? filterState.query !== normalized || !filterState.closed.has(id) : !collapsed.has(id);
  }
  function toggleFolder(id: string) {
    if (!normalized) { toggle(id); return; }
    const closed = new Set(filterState.query === normalized ? filterState.closed : []);
    if (closed.has(id)) closed.delete(id); else closed.add(id);
    setFilterState({ query: normalized, closed });
  }
  function visibleFolders(items: ExplorerFolder<T>[], depth = 0): (ExplorerFolder<T> & { depth: number })[] {
    return items.flatMap((folder) => {
      const children = visibleFolders(folder.children ?? [], depth + 1);
      const requests = folder.requests.filter(({ draft }) => !normalized || `${draft.name} ${draft.method ?? ""} ${draft.url ?? ""}`.toLowerCase().includes(normalized));
      if (normalized && !folder.name.toLowerCase().includes(normalized) && !requests.length && !children.length) return [];
      return [{ ...folder, requests, depth }, ...(isOpen(folder.id) ? children : [])];
    });
  }
  const folders = visibleFolders(project?.folders ?? []);
  const rootRequests = project?.requests?.filter(({ draft }) => !normalized || `${draft.name} ${draft.method ?? ""} ${draft.url ?? ""}`.toLowerCase().includes(normalized)) ?? [];
  const projectOpen = isOpen(project?.id ?? "");
  const orderedResources = [
    ...(projectOpen ? rootRequests.filter(({ draft }) => !draft.pending).map(({ id }) => ({ kind: "request" as const, id })) : []),
    ...folders.filter(({ pending }) => !pending).flatMap((folder) => [{ kind: "folder" as const, id: folder.id }, ...(isOpen(folder.id) ? folder.requests.filter(({ draft }) => !draft.pending).map(({ id }) => ({ kind: "request" as const, id })) : [])]),
  ];
  function rowSelection(resource: ExplorerResourceRef, event: MouseEvent<HTMLButtonElement>) {
    const anchor = rangeAnchor.current;
    if (event.shiftKey && anchor && anchor.projectId === project?.id && anchor.version === selectionVersion && anchor.query === normalized) {
      const start = orderedResources.findIndex(({ id }) => id === anchor.id);
      const end = orderedResources.findIndex(({ id }) => id === resource.id);
      if (start >= 0 && end >= 0) setSelectionState({ projectId: project?.id, version: selectionVersion, query: normalized, resources: orderedResources.slice(Math.min(start, end), Math.max(start, end) + 1) });
    } else if (event.ctrlKey || event.metaKey) {
      setSelectionState((before) => {
        const current = before.projectId === project?.id && before.version === selectionVersion && before.query === normalized ? before.resources : selection;
        return { projectId: project?.id, version: selectionVersion, query: normalized, resources: current.some(({ id }) => id === resource.id)
          ? current.filter(({ id }) => id !== resource.id) : [...current, resource] };
      });
      rangeAnchor.current = { id: resource.id, projectId: project?.id, version: selectionVersion, query: normalized };
    } else { setSelectionState({ projectId: project?.id, version: selectionVersion, query: normalized, resources: [resource] }); rangeAnchor.current = { id: resource.id, projectId: project?.id, version: selectionVersion, query: normalized }; }
  }
  function chosen(resource: ExplorerResourceRef) { return selection.some(({ id }) => id === resource.id) ? selection : [resource]; }
  function dragStart(event: DragEvent, resource: ExplorerResourceRef) {
    if (!canEdit) { event.preventDefault(); return; }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-studio-explorer", JSON.stringify(chosen(resource)));
  }
  function drop(event: DragEvent, destinationId: string | null) {
    const payload = event.dataTransfer.getData("application/x-studio-explorer");
    if (!payload) return;
    event.preventDefault(); event.stopPropagation();
    try {
      const items = JSON.parse(payload) as ExplorerResourceRef[];
      if (items.length && items.every((item) => (item.kind === "folder" || item.kind === "request") && typeof item.id === "string")) onResourceOperation?.("move", items, destinationId);
    } catch { /* Ignore drag data from other sources. */ }
  }
  const opActions = (resource: ExplorerResourceRef, destinationId: string | null = null) => resourceActions(chosen(resource), destinationId);
  const allFolders = (items: ExplorerFolder<T>[]): ExplorerFolder<T>[] => items.flatMap((folder) => [folder, ...allFolders(folder.children ?? [])]);
  const newFolder = naming?.kind === "new-folder" ? naming : null;
  const newRequest = naming?.kind === "new-request" ? naming : null;
  const requestLabel = selectedFolder ? `New request in ${allFolders(project?.folders ?? []).find(({ id }) => id === selectedFolder)?.name ?? "folder"}` : "New request";
  const folderCount = allFolders(project?.folders ?? []).length;
  const requestCount = rootRequests.length + allFolders(project?.folders ?? []).reduce((total, folder) => total + folder.requests.length, 0);
  const beginRequest = (folderId = selectedFolder) => startNaming({ kind: "new-request", folderId });
  const beginFolder = (parentCollectionId?: string) => startNaming({ kind: "new-folder", parentCollectionId });

  const label = (text: string) => normalized ? <SearchMatch text={text} query={normalized} truncate /> : <OverflowLabel text={text} />;

  function contextButton(row: Element | null) {
    return row?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  }

  function treeKey(event: KeyboardEvent<HTMLButtonElement>, id: string, kind?: "rename-folder" | "rename-request", remove?: MenuAction) {
    if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
      event.preventDefault();
      contextButton(event.currentTarget.closest(".dp-tree-row"))?.click();
    }
    if (event.key === "Delete" && remove) { event.preventDefault(); remove.run(); }
    if (event.key === "F2" && kind && canEdit) {
      event.preventDefault();
      startNaming({ kind, id });
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const nodes = Array.from(event.currentTarget.closest(".dp-tree")?.querySelectorAll<HTMLButtonElement>("button.dp-tree-resource") ?? []);
      const current = nodes.indexOf(event.currentTarget);
      const index = event.key === "Home" ? 0 : event.key === "End" ? nodes.length - 1
        : event.key === "ArrowDown" ? Math.min(current + 1, nodes.length - 1) : Math.max(current - 1, 0);
      nodes[index]?.focus();
    }
  }

  return <aside className="dp-explorer" aria-label="Resource explorer">
    <div className="dp-explorer-head"><h2>Explorer</h2><div className="dp-actions">
      <ActionButton variant="quiet" id="dp-new-explorer-request" title={requestLabel} aria-label="New request in explorer" onClick={() => beginRequest()} reason={!project ? "Choose a project first." : !canEdit ? "An editor role is required." : undefined}><FilePlus size={15} /></ActionButton>
      <ActionButton variant="quiet" id="dp-new-explorer-folder" title="New folder" aria-label="New folder" onClick={() => beginFolder()} reason={!project ? "Choose a project first." : !canEdit ? "An editor role is required." : undefined}><FolderPlus size={15} /></ActionButton>
      <ActionMenu label="Explorer more actions" actions={explorerActions} />
    </div></div>
    <div className="dp-explorer-search"><SearchField label="Find requests" value={search} onChange={setSearch} shortcut="Ctrl K" /></div>
    <div className="dp-tree" onKeyDown={(event) => {
      if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented || event.target instanceof Element && event.target.closest("input, textarea, [contenteditable='true'], .cm-editor")) return;
      if (event.key.toLowerCase() === "c" || event.key.toLowerCase() === "x") {
        const activeId = document.activeElement instanceof HTMLElement ? document.activeElement.id.replace("dp-resource-", "") : "";
        const resources = selection.length ? selection : orderedResources.filter(({ id }) => id === activeId);
        if (!resources.length) return;
        event.preventDefault(); onClipboardAction?.(event.key.toLowerCase() === "c" ? "copy" : "cut", resources, null);
      } else if (event.key.toLowerCase() === "v") {
        event.preventDefault();
        const focusedId = document.activeElement instanceof HTMLElement ? document.activeElement.id.replace("dp-resource-", "") : "";
        const destination = folders.some(({ id }) => id === focusedId) ? focusedId : selectedFolder ?? null;
        onClipboardAction?.("paste", [], destination);
      }
    }} onDragOver={(event) => { if (canEdit && event.target === event.currentTarget) event.preventDefault(); }} onDrop={(event) => { if (event.target === event.currentTarget) drop(event, null); }} onContextMenu={(event) => {
      if (!(event.target instanceof Element) || event.target.closest("input, form")) return;
      const button = contextButton(event.target.closest(".dp-tree-row"));
      if (button) { event.preventDefault(); if (button.getAttribute("aria-expanded") !== "true") button.click(); }
      else {
        event.preventDefault();
        const trigger = contextTrigger.current?.querySelector<HTMLButtonElement>("button");
        if (trigger) { trigger.style.left = `${event.clientX}px`; trigger.style.top = `${event.clientY}px`; trigger.click(); }
      }
    }}>
      <div ref={contextTrigger}><ActionMenu label="Explorer empty space actions" actions={[...resourceActions(selection, null), ...rootActions]} className="dp-context-anchor" /></div>
      {project ? <>
        <div className="dp-tree-row dp-tree-project" data-editing={Boolean(projectName)}>
          {projectName ? <div className="dp-tree-resource">
            {projectOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<Folders size={15} /><InlineName label="Rename project" {...projectName} />
          </div> : <>
          <button id={`dp-resource-${project.id}`} className="dp-tree-resource" type="button" aria-expanded={projectOpen} onDragOver={(event) => { if (canEdit) event.preventDefault(); }} onDrop={(event) => drop(event, null)} onClick={() => toggleFolder(project.id)}
            onKeyDown={(event) => {
              treeKey(event, project.id);
              if (event.key === "F2" && canEdit) { event.preventDefault(); renameProject(); }
              if ((event.key === "ArrowRight" && !projectOpen) || (event.key === "ArrowLeft" && projectOpen)) { event.preventDefault(); toggleFolder(project.id); }
            }}>
            {projectOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<Folders size={15} />{label(project.name)}
          </button><ActionMenu label={`Actions for ${project.name} in explorer`} actions={projectActions} /></>}
        </div>
        {projectOpen && newFolder && !newFolder.parentCollectionId && <div className="dp-tree-row dp-tree-folder" data-editing="true"><div className="dp-tree-resource">
          <ChevronRight size={12} /><Folder size={14} /><InlineName label="Folder name" input={nameInput} commit={commit} cancel={cancel} />
        </div></div>}
        {projectOpen && newRequest && !newRequest.folderId && <div className="dp-tree-row dp-tree-request" data-editing="true"><div className="dp-tree-resource">
          <FileText size={14} /><InlineName label="Request name" placeholder="New request name" input={nameInput} commit={commit} cancel={cancel} />
        </div></div>}
        {projectOpen && rootRequests.map((request) => <div className="dp-tree-row dp-tree-request" key={request.id} data-active={active === request.id} data-multi-selected={selection.some(({ id }) => id === request.id) || undefined} data-pending={request.draft.pending || undefined} aria-busy={request.draft.pending || undefined}>
          <button id={`dp-resource-${request.id}`} className="dp-tree-resource" type="button" disabled={request.draft.pending} draggable={canEdit && !request.draft.pending} onDragStart={(event) => dragStart(event, { kind: "request", id: request.id })} onClick={(event) => { rowSelection({ kind: "request", id: request.id }, event); if (!event.ctrlKey && !event.metaKey && !event.shiftKey) clickRequest(request.id); }}
            onKeyDown={(event) => treeKey(event, request.id, request.draft.pending ? undefined : "rename-request", opActions({ kind: "request", id: request.id }).find(({ label }) => label.startsWith("Delete")))}
            aria-label={`${request.draft.method ?? "Incomplete"} ${request.draft.name}`}>
            {request.draft.method ? <MethodTag method={request.draft.method} /> : <FileText size={14} />}
            {label(request.draft.name)}
          </button>{request.draft.pending ? <span className="dp-pending-indicator-slot" aria-hidden="true"><i /></span>
            : <ActionMenu label={`Actions for ${request.draft.name}`} actions={[...requestActions(request), ...opActions({ kind: "request", id: request.id })]} />}
        </div>)}
        {projectOpen && folders.map((folder) => {
          const open = isOpen(folder.id);
          const actions = folder.pending ? [] : folderActions(folder);
          const FolderIcon = open ? FolderOpen : Folder;
          const renameFolder = naming?.kind === "rename-folder" && naming.id === folder.id;
          return <div key={folder.id} className="dp-tree-group">
            <div className="dp-tree-row dp-tree-folder" data-editing={renameFolder} data-selected={selectedFolder === folder.id} data-multi-selected={selection.some(({ id }) => id === folder.id) || undefined} data-pending={folder.pending || undefined} aria-busy={folder.pending || undefined}
              style={{ "--dp-folder-depth": folder.depth } as React.CSSProperties}>
              {renameFolder ? <div className="dp-tree-resource">
                {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<FolderIcon size={14} />
                <InlineName label="Rename folder" input={nameInput} commit={commit} cancel={cancel} /><span className="dp-count">{folder.requests.length}</span>
              </div> : <>
                <button id={`dp-resource-${folder.id}`} className="dp-tree-resource" type="button" aria-expanded={open} draggable={canEdit && !folder.pending} onDragStart={(event) => dragStart(event, { kind: "folder", id: folder.id })} onDragOver={(event) => { if (canEdit && !folder.pending) event.preventDefault(); }} onDrop={(event) => { if (!folder.pending) drop(event, folder.id); }} onClick={(event) => { if (!folder.pending) rowSelection({ kind: "folder", id: folder.id }, event); if (!event.ctrlKey && !event.metaKey && !event.shiftKey) toggleFolder(folder.id); }}
                  onKeyDown={(event) => {
                    treeKey(event, folder.id, folder.pending ? undefined : "rename-folder", opActions({ kind: "folder", id: folder.id }, folder.id).find(({ label }) => label.startsWith("Delete")));
                    if ((event.key === "ArrowRight" && !open) || (event.key === "ArrowLeft" && open)) { event.preventDefault(); toggleFolder(folder.id); }
                  }}>
                  {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<FolderIcon size={14} />{label(folder.name)}
                  <span className="dp-count">{folder.requests.length}</span>
                </button>
                <div className="dp-row-actions">
                  {canEdit && !folder.pending && <Button variant="quiet" title={`New request in ${folder.name}`} aria-label={`New request in ${folder.name}`} onClick={() => beginRequest(folder.id)}><Plus size={13} /></Button>}
                  {folder.pending ? <><span className="dp-row-action-spacer" aria-hidden="true" />
                    <span className="dp-pending-indicator-slot" aria-hidden="true"><i /></span></>
                    : actions.length > 0 && <ActionMenu label={`Actions for ${folder.name}`} actions={[...actions, ...opActions({ kind: "folder", id: folder.id }, folder.id)]} />}
                </div>
              </>}
            </div>
            {open && newFolder?.parentCollectionId === folder.id && <div className="dp-tree-row dp-tree-folder" data-editing="true"><div className="dp-tree-resource">
              <Folder size={14} /><InlineName label="Folder name" input={nameInput} commit={commit} cancel={cancel} />
            </div></div>}
            {open && newRequest?.folderId === folder.id && <div className="dp-tree-row dp-tree-request" data-editing="true"><div className="dp-tree-resource">
              <FileText size={14} /><InlineName label="Request name" placeholder="New request name" input={nameInput} commit={commit} cancel={cancel} />
            </div></div>}
            {open && folder.requests.map((request) => {
              const renaming = naming?.kind === "rename-request" && naming.id === request.id;
              const actions = request.draft.pending ? [] : requestActions(request, folder);
              return <div className="dp-tree-row dp-tree-request" key={request.id} data-editing={renaming} data-active={active === request.id} data-multi-selected={selection.some(({ id }) => id === request.id) || undefined} data-pending={request.draft.pending || undefined} aria-busy={request.draft.pending || undefined}>
                {renaming ? <div className="dp-tree-resource">{request.draft.method && <MethodTag method={request.draft.method} />}<InlineName label="Rename request" input={nameInput} commit={commit} cancel={cancel} /></div> : <>
                  <button id={`dp-resource-${request.id}`} className="dp-tree-resource" type="button" disabled={request.draft.pending} draggable={canEdit && !request.draft.pending} aria-current={active === request.id ? "true" : undefined}
                    onDragStart={(event) => dragStart(event, { kind: "request", id: request.id })} onClick={(event) => { rowSelection({ kind: "request", id: request.id }, event); if (!event.ctrlKey && !event.metaKey && !event.shiftKey) clickRequest(request.id); }} onKeyDown={(event) => treeKey(event, request.id, request.draft.pending ? undefined : "rename-request", opActions({ kind: "request", id: request.id }, folder.id).find(({ label }) => label.startsWith("Delete")))}
                    aria-label={`${request.draft.method} ${request.draft.name}`}>
                    {request.draft.method && normalized && request.draft.method.toLowerCase().includes(normalized)
                      ? <span className="studio-method font-mono shrink-0" data-method={request.draft.method}><SearchMatch text={request.draft.method} query={normalized} /></span>
                      : request.draft.method ? <MethodTag method={request.draft.method} /> : <FileText size={14} />}
                    {label(request.draft.name)}
                  </button>
                  {request.draft.pending ? <span className="dp-pending-indicator-slot" aria-hidden="true"><i /></span>
                    : <ActionMenu label={`Actions for ${request.draft.name}`} actions={[...actions, ...opActions({ kind: "request", id: request.id }, folder.id)]} />}
                </>}
              </div>;
            })}
          </div>;
        })}
        {projectOpen && folders.length === 0 && !rootRequests.length && !newFolder && !newRequest && <Blank title={normalized ? "No matching requests" : "No requests or folders yet"}
          action={(normalized || canEdit) && <Button variant="quiet" onClick={normalized ? () => setSearch("") : () => beginFolder()}>{normalized ? "Clear search" : "New folder"}</Button>}>
          {normalized ? "Search by name, method or URL." : canEdit ? "Create a request or folder in this project." : "Resources added by workspace editors will appear here."}
        </Blank>}
      </> : <Blank title="Choose a project">Open a project to browse its saved requests.</Blank>}
    </div>
    {project && <div className="dp-explorer-foot"><Folder size={13} />{folderCount} {folderCount === 1 ? "folder" : "folders"} <span>·</span> {requestCount} {requestCount === 1 ? "request" : "requests"}</div>}
  </aside>;
}

export type EditorTab = { id: string; draft: ExplorerDraft; dirty: boolean; saved?: boolean };

export function EditorTabs({ tabs, active, open, rename, close, closeMany, create, createReason, reorder }: {
  tabs: EditorTab[]; active?: string; open: (id: string) => void; rename?: (id: string) => void; close: (id: string) => void; closeMany: (ids: string[]) => void; create: () => void; createReason?: string; reorder?: (sourceId: string, targetId: string) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const dragged = useRef<string | undefined>(undefined);
  const [overflowing, setOverflowing] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | undefined>(undefined);
  const cleanSaved = tabs.filter(({ saved, dirty }) => saved && !dirty);
  function showActions(id: string) {
    if (id !== active) open(id);
    requestAnimationFrame(() => actions.current?.querySelector("button")?.click());
  }
  useLayoutEffect(() => {
    const region = strip.current;
    if (!region) return;
    function measure() {
      if (!region) return;
      setOverflowing(region.scrollWidth > region.clientWidth + 1);
      const target = region.querySelector('[aria-selected="true"]')?.parentElement;
      if (!target) return;
      const offset = target.getBoundingClientRect().left - region.getBoundingClientRect().left + region.scrollLeft;
      if (offset < region.scrollLeft) region.scrollLeft = offset;
      else if (offset + target.offsetWidth > region.scrollLeft + region.clientWidth) region.scrollLeft = offset + target.offsetWidth - region.clientWidth;
    }
    function scrollTabs(event: WheelEvent) {
      if (!region || event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      if (region.scrollWidth <= region.clientWidth || !event.cancelable) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? region.clientWidth : 1;
      const prior = region.scrollLeft;
      region.scrollLeft += event.deltaY * unit;
      if (prior !== region.scrollLeft) event.preventDefault();
    }
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    for (const child of region.children) observer.observe(child);
    region.addEventListener("wheel", scrollTabs, { passive: false });
    return () => {
      observer.disconnect();
      region.removeEventListener("wheel", scrollTabs);
    };
  }, [active, tabs.length]);
  return <div className="dp-tab-strip">
    <div className="dp-open-tabs" ref={strip} role="tablist" aria-label="Open requests" onDragOver={(event) => {
      if (!dragged.current || !strip.current) return;
      event.preventDefault();
      const box = strip.current.getBoundingClientRect();
      if (event.clientX < box.left + 24) strip.current.scrollLeft -= 12;
      else if (event.clientX > box.right - 24) strip.current.scrollLeft += 12;
    }} onDragEnd={() => { dragged.current = undefined; setDropTarget(undefined); }}>
      {tabs.map(({ id, draft, dirty }, index) => <div key={id} className="dp-open-tab" data-active={id === active} data-drop-before={dropTarget === id || undefined} role="presentation"
        onDragOver={(event) => { if (dragged.current && dragged.current !== id) { event.preventDefault(); setDropTarget(id); } }}
        onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const sourceId = dragged.current; dragged.current = undefined; setDropTarget(undefined); if (sourceId && sourceId !== id) reorder?.(sourceId, id); }}>
        <button type="button" role="tab" id={`dp-request-tab-${id}`} aria-controls="dp-active-request" aria-selected={id === active}
          draggable onDragStart={(event) => { dragged.current = id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", id); }}
          aria-label={`${draft.method} ${draft.name}${dirty ? ", unsaved changes" : ""}`}
          tabIndex={id === active || (!active && index === 0) ? 0 : -1} onClick={() => { if (!dragged.current) open(id); }} onDoubleClick={rename ? () => rename(id) : undefined} onContextMenu={(event) => { event.preventDefault(); showActions(id); }}
          onKeyDown={(event) => {
            if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") { event.preventDefault(); showActions(id); return; }
            if (event.key === "F2" && rename) { event.preventDefault(); rename(id); return; }
            const target = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
              : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
            if (event.key === "Delete") { event.preventDefault(); close(id); }
            if (target < 0) return;
            event.preventDefault();
            open(tabs[target].id);
            document.getElementById(`dp-request-tab-${tabs[target].id}`)?.focus();
          }}><MethodTag method={draft.method ?? "GET"} /><OverflowLabel text={draft.name} /></button>
        <Button variant="quiet" className="dp-close-tab" title={`Close ${draft.name}`} aria-label={`Close ${draft.name}${dirty ? ", unsaved changes" : ""}`}
          onClick={() => close(id)}>{dirty && <i className="dp-dot dp-dirty" />}<X size={13} /></Button>
      </div>)}
    </div>
    <ActionButton variant="quiet" title="New request" aria-label="New request" onClick={create} reason={createReason} className="dp-new-tab"><Plus size={16} /></ActionButton>
    {active && <div className="dp-tab-actions">
      <div className="dp-tab-overflow" data-overflowing={overflowing}>
        {overflowing && <ActionMenu label="Open request tabs" icon={<ChevronDown size={15} aria-hidden="true" />} actions={tabs.map(({ id, draft, dirty }) => ({
          id, label: `${draft.method} ${draft.name}${dirty ? " •" : ""}`, current: id === active, run: () => {
            open(id);
            requestAnimationFrame(() => {
              const target = document.getElementById(`dp-request-tab-${id}`);
              target?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
              target?.focus({ preventScroll: true });
            });
          },
        }))} />}
      </div>
      <div ref={actions}><ActionMenu label="Request tab actions" actions={[
      ...(rename ? [{ label: "Rename", shortcut: "F2", run: () => rename(active) }] : []), { label: "Close", shortcut: "Delete", separator: true, run: () => close(active) },
      ...(tabs.length > 1 ? [{ label: "Close others", run: () => closeMany(tabs.filter(({ id }) => id !== active).map(({ id }) => id)) }] : []),
      ...(cleanSaved.length ? [{ label: "Close saved tabs", run: () => closeMany(cleanSaved.map(({ id }) => id)) }] : []),
      { label: "Close all", run: () => closeMany(tabs.map(({ id }) => id)) },
    ]} /></div></div>}
  </div>;
}
