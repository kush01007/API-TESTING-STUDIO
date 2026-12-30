/** Purpose: Provides the searchable resource tree and open request tabs. */

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { explorerWindow, rowHeight } from "./explorer-window";
import { ChevronDown, ChevronRight, FilePlus, FileText, Folder, FolderOpen, FolderPlus, Folders, Plus, X } from "lucide-react";
import { Button, MethodTag } from "@/features/playground/workspace-controls";
import { ActionMenu, type MenuAction } from "./action-menu";
import { OverflowLabel } from "@/features/playground/workspace-tooltip";
import { ActionButton, Blank, InlineName, SearchField, SearchMatch, type NameEditor, type NameInput } from "./controls";
import { countExplorerResources, explorerCreationDestination, explorerSelection, visibleExplorerRows, type ExplorerDraft, type ExplorerFolder, type ExplorerProject, type ExplorerRequest, type ExplorerResourceRef } from "./explorer-tree";

export type { ExplorerResourceRef } from "./explorer-tree";
export type ExplorerNaming =
  | { kind: "new-folder"; parentCollectionId?: string }
  | { kind: "new-request"; folderId?: string }
  | { kind: "rename-folder" | "rename-request"; id: string };

const dragType = "application/x-studio-explorer";

export function Explorer<T extends ExplorerRequest>({ canEdit = true, project, active, selectionVersion, createdFolder, search, setSearch, collapsed, toggle,
  clickRequest, requestActions, folderActions, projectActions, projectName, renameProject, explorerActions,
  startNaming, naming, nameInput, commit, cancel, resourceActions, rootActions, onResourceOperation, onClipboardAction }: {
  canEdit?: boolean; project?: ExplorerProject<T>; active?: string; selectionVersion: number; createdFolder?: string; search: string; setSearch: (text: string) => void;
  collapsed: Set<string>; toggle: (id: string) => void; clickRequest: (id: string) => void;
  requestActions: (request: T) => MenuAction[]; folderActions: (folder: ExplorerFolder<T>) => MenuAction[];
  projectActions: MenuAction[]; projectName: NameEditor | null; renameProject: () => void; explorerActions: MenuAction[];
  startNaming: (edit: ExplorerNaming) => void; naming: ExplorerNaming | null; nameInput: NameInput;
  commit: (name: string, restoreFocus?: boolean) => void; cancel: (restoreFocus: boolean) => void;
  resourceActions: (resources: ExplorerResourceRef[], destinationId: string | null) => MenuAction[];
  rootActions: MenuAction[];
  onResourceOperation: (operation: "move", resources: ExplorerResourceRef[], destinationId: string | null) => void;
  onClipboardAction: (operation: "cut" | "copy" | "paste", resources: ExplorerResourceRef[], destinationId: string | null) => void;
}) {
  const query = search.trim().toLowerCase();
  const [filter, setFilter] = useState({ query: "", closed: new Set<string>() });
  const [interaction, setInteraction] = useState<{ version: number; resources: ExplorerResourceRef[]; anchor?: string; focused?: string; root?: boolean }>();
  const [dropTarget, setDropTarget] = useState<string>();
  const tree = useRef<HTMLDivElement>(null);
  const contextTrigger = useRef<HTMLDivElement>(null);
  const isOpen = (id: string) => query ? filter.query !== query || !filter.closed.has(id) : !collapsed.has(id);
  const [viewport, setViewport] = useState({ top: 0, height: 720 });
  const [focused, setFocused] = useState<string>();
  const rows = useMemo(() => project ? visibleExplorerRows(project, query, (id) =>
    query ? filter.query !== query || !filter.closed.has(id) : !collapsed.has(id)) : [], [project, query, filter, collapsed]);
  const pinned = naming && "id" in naming ? naming.id : focused;
  const windowed = useMemo(() => explorerWindow(rows, viewport.top, viewport.height, pinned), [rows, viewport, pinned]);
  const positions = useMemo(() => new Map(rows.map((row, index) => [row.id, index])), [rows]);
  const ordered = rows.filter((row) => row.kind === "folder" ? !row.item.pending : !row.item.draft.pending)
    .map(({ kind, id }) => ({ kind, id }));
  const activeParent = rows.find(({ id }) => id === active)?.parentId;
  const visibleIds = new Set(ordered.map(({ id }) => id));
  // An editor navigation replaces Explorer selection once. Later tree clicks own it until the next navigation.
  const override = interaction?.version === selectionVersion ? interaction : undefined;
  const selection = (override?.resources ?? (createdFolder ? [{ kind: "folder" as const, id: createdFolder }] : active ? [{ kind: "request" as const, id: active }] : []))
    .filter(({ id }) => visibleIds.has(id));
  const selected = new Set(selection.map(({ id }) => id));
  const childrenByParent = new Map<string | null, typeof rows>();
  for (const row of rows) {
    const siblings = childrenByParent.get(row.parentId) ?? [];
    siblings.push(row);
    childrenByParent.set(row.parentId, siblings);
  }
  const toolbarDestination = explorerCreationDestination(rows, selection, override?.focused);
  function clearSelection(root = false) {
    setInteraction({ version: selectionVersion, resources: [], root });
  }
  function createFromToolbar(kind: "new-request" | "new-folder") {
    if (kind === "new-request") startNaming({ kind, folderId: toolbarDestination });
    else startNaming({ kind, parentCollectionId: toolbarDestination });
  }

  useLayoutEffect(() => {
    const node = tree.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setViewport({ height: node.clientHeight, top: node.scrollTop }));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const revealRow = useCallback((id: string, focus = false) => {
    const node = tree.current;
    const index = positions.get(id);
    if (!node || index === undefined) return;
    const y = rowHeight * (index + 1) + 3;
    if (y < node.scrollTop) node.scrollTop = y;
    else if (y + rowHeight > node.scrollTop + node.clientHeight) node.scrollTop = y + rowHeight - node.clientHeight;
    setViewport({ top: node.scrollTop, height: node.clientHeight });
    if (focus) {
      setFocused(id);
      requestAnimationFrame(() => document.getElementById("dp-resource-" + id)?.focus({ preventScroll: true }));
    }
  }, [positions]);

  useLayoutEffect(() => {
    const revealed = createdFolder ?? active;
    if (!revealed) return;
    if (rows.length > 100) { revealRow(revealed); return; }
    const row = document.getElementById(`dp-resource-${revealed}`);
    if (row && tree.current?.contains(row) && row.getClientRects().length) {
      row.scrollIntoView({ block: "nearest" });
    }
  }, [active, createdFolder, selectionVersion, rows.length, revealRow]);

  function toggleFolder(id: string) {
    if (!query) { toggle(id); return; }
    const closed = new Set(filter.query === query ? filter.closed : []);
    if (closed.has(id)) closed.delete(id); else closed.add(id);
    setFilter({ query, closed });
  }
  function select(resource: ExplorerResourceRef, event: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">) {
    const mode = event.shiftKey ? "range" : event.ctrlKey || event.metaKey ? "toggle" : "single";
    const anchor = override ? override.anchor : createdFolder ?? active;
    const resources = explorerSelection(ordered, selection, resource, mode, anchor);
    setInteraction({ version: selectionVersion, resources, focused: resource.id, anchor: mode === "range" && anchor && visibleIds.has(anchor) ? anchor : resource.id });
    return mode === "single";
  }
  const chosen = (resource: ExplorerResourceRef) => selected.has(resource.id) ? selection : [resource];
  const label = (name: string) => query ? <SearchMatch text={name} query={query} truncate /> : <OverflowLabel text={name} />;

  function dragStart(event: DragEvent, resource: ExplorerResourceRef) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(dragType, JSON.stringify(chosen(resource)));
  }
  function destination(id: string, folderId: string | null, enabled = true) {
    return {
      onDragOver(event: DragEvent) {
        if (!enabled) { event.stopPropagation(); setDropTarget(undefined); return; }
        if (!canEdit || !event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setDropTarget(id);
      },
      onDragLeave(event: DragEvent) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDropTarget((current) => current === id ? undefined : current);
      },
      onDrop(event: DragEvent) {
        if (!event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        event.stopPropagation();
        setDropTarget(undefined);
        if (!canEdit || !enabled) return;
        try {
          const items: unknown = JSON.parse(event.dataTransfer.getData(dragType));
          if (Array.isArray(items) && items.length && items.every((item) =>
            item && (item.kind === "folder" || item.kind === "request") && typeof item.id === "string")) {
            onResourceOperation("move", items, folderId);
          }
        } catch { /* Ignore malformed drag data. */ }
      },
    };
  }
  function contextButton(row: Element | null) {
    return row?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  }
  function treeKey(event: KeyboardEvent<HTMLButtonElement>, resource?: ExplorerResourceRef, actions: MenuAction[] = []) {
    if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
      event.preventDefault();
      contextButton(event.currentTarget.closest(".dp-tree-row"))?.click();
    } else if (event.key === "Delete") {
      const remove = actions.find(({ label }) => label.startsWith("Delete"));
      if (remove) { event.preventDefault(); remove.run(); }
    } else if (event.key === "F2" && canEdit) {
      event.preventDefault();
      if (resource) startNaming({ kind: resource.kind === "folder" ? "rename-folder" : "rename-request", id: resource.id });
      else renameProject();
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const current = resource ? ordered.findIndex(({ id }) => id === resource.id) : -1;
      const index = event.key === "Home" ? -1 : event.key === "End" ? ordered.length - 1 :
        event.key === "ArrowDown" ? Math.min(current + 1, ordered.length - 1) : Math.max(current - 1, -1);
      const next = ordered[index]?.id;
      if (!next) document.getElementById("dp-resource-" + project?.id)?.focus();
      else if (rows.length > 100) revealRow(next, true);
      else document.getElementById("dp-resource-" + next)?.focus();
    }
  }

  const style = (depth: number) => ({ "--dp-depth": depth }) as CSSProperties;
  function disclosure(id: string, name: string, open: boolean, disabled?: boolean) {
    // The hit target covers the original inline chevron without nesting one button inside another.
    return <button type="button" className="dp-tree-chevron"
      aria-label={`${open ? "Collapse" : "Expand"} ${name}`} aria-expanded={open}
      tabIndex={-1} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => toggleFolder(id)} />;
  }
  function inlineCreation(parentId: string | null, depth: number) {
    if (naming?.kind !== "new-folder" && naming?.kind !== "new-request") return null;
    const folder = naming.kind === "new-folder";
    if ((folder ? naming.parentCollectionId ?? null : naming.folderId ?? null) !== parentId) return null;
    return <div className={`dp-tree-row ${folder ? "dp-tree-folder" : "dp-tree-request"}`} style={style(depth)} data-editing="true" data-root-request={!folder && parentId === null || undefined}>
      <div className="dp-tree-resource">
        {folder ? <><ChevronRight size={12} /><Folder size={14} /></> : <FileText size={14} />}
        <InlineName label={folder ? "Folder name" : "Request name"} input={nameInput} commit={commit} cancel={cancel} pending={!canEdit} finishOnOutside createRow />
      </div>
    </div>;
  }
  function renderRow(row: (typeof rows)[number]): ReactNode {
    const { id, kind, item, depth, parentId } = row;
    const folder = kind === "folder";
    const pending = folder ? item.pending : item.draft.pending;
    const isSelected = selected.has(id) || pending && !override && (createdFolder ?? active) === id;
    const name = folder ? item.name : item.draft.name;
    const open = folder && isOpen(id);
    const renaming = naming?.kind === (folder ? "rename-folder" : "rename-request") && "id" in naming && naming.id === id;
    const resource = { kind, id };
    const directActions = folder ? folderActions(item) : requestActions(item);
    const operations = pending ? [] : resourceActions(chosen(resource), folder ? id : parentId);
    const FolderIcon = open ? FolderOpen : Folder;
    const method = folder ? null : item.draft.method;
    const resourceMark = folder ? <>{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<FolderIcon size={14} /></>
      : method && query && method.toLowerCase().includes(query)
        ? <span className="studio-method shrink-0 font-mono text-xs font-semibold" data-method={method}><SearchMatch text={method} query={query} /></span>
        : method ? <MethodTag method={method} /> : <FileText size={14} />;
    const folderCount = folder && <span className="dp-count" aria-hidden="true">{countExplorerResources(item.children ?? [], item.requests.length).requests}</span>;
    const actions = pending ? <span className="dp-pending-indicator-slot" aria-hidden="true"><i /></span>
      : <ActionMenu label={`Actions for ${name}`} actions={selection.length > 1 && selected.has(id) ? operations : [...directActions, ...operations]} />;
    return <div key={`${kind}:${id}`} className={folder ? "dp-tree-group" : undefined} style={folder ? style(depth) : undefined}>
      <div className={`dp-tree-row dp-tree-${kind}`} style={style(depth)} data-editing={renaming || undefined}
        data-selected={isSelected || undefined} data-drop-target={dropTarget === id || undefined}
        data-active-guide={!folder && (parentId === null ? id === active : parentId === activeParent) || undefined}
        data-root-request={!folder && parentId === null || undefined}
        data-pending={pending || undefined} aria-busy={pending || undefined} data-resource-id={id}
        {...destination(id, folder ? id : parentId, !pending && !renaming)}>
        {folder && !renaming && disclosure(id, name, open, pending)}
        {renaming ? <div className="dp-tree-resource">
          {resourceMark}
          <InlineName label={folder ? "Rename folder" : "Rename request"} input={nameInput} commit={commit} cancel={cancel} pending={!canEdit} finishOnOutside />
          {folderCount}
        </div> : <>
          <button id={`dp-resource-${id}`} className="dp-tree-resource" type="button" disabled={pending}
            aria-expanded={folder ? open : undefined} aria-pressed={Boolean(isSelected)}
            aria-current={!folder && active === id ? "true" : undefined}
            aria-label={folder ? name : `${item.draft.method ?? "Incomplete"} ${name}`}
            draggable={canEdit && !pending} onDragStart={(event) => dragStart(event, resource)}
            onClick={(event) => {
              if (!select(resource, event)) return;
              if (folder) toggleFolder(id);
              else clickRequest(id);
            }}
            onKeyDown={(event) => {
              treeKey(event, resource, operations);
              if (folder && ((event.key === "ArrowRight" && !open) || (event.key === "ArrowLeft" && open))) {
                event.preventDefault(); toggleFolder(id);
              }
            }}>
            {resourceMark}{label(name)}{folderCount}
          </button>
          {folder ? <div className="dp-row-actions">
            {canEdit && !pending && <Button variant="quiet" title={`New request in ${name}`} aria-label={`New request in ${name}`}
              onClick={() => startNaming({ kind: "new-request", folderId: id })}><Plus size={13} aria-hidden="true" /></Button>}
            {pending && <span className="dp-row-action-spacer" aria-hidden="true" />}
            {actions}
          </div> : actions}
        </>}
      </div>
      {open && inlineCreation(id, depth + 1)}
      {open && renderChildren(id)}
    </div>;
  }
  function renderChildren(parentId: string | null) {
    const children = childrenByParent.get(parentId);
    if (!children) return null;
    if (rows.length <= 100) return children.map(renderRow);
    const elements: ReactNode[] = [];
    let skipped = 0;
    function spacer(key: string) {
      if (!skipped) return;
      elements.push(<div key={"space:" + key} aria-hidden="true" style={{ height: skipped * rowHeight }} />);
      skipped = 0;
    }
    for (const row of children) {
      const index = positions.get(row.id)!;
      if (index >= windowed.start && index < windowed.end || row.id === pinned || windowed.parents.has(row.id)) {
        spacer(row.id);
        elements.push(renderRow(row));
      } else {
        let end = index + 1;
        while (end < rows.length && rows[end].depth > row.depth) end++;
        skipped += end - index;
      }
    }
    spacer("end");
    return elements;
  }

  const total = countExplorerResources(project?.folders ?? [], project?.requests?.length);
  const projectOpen = project && isOpen(project.id);
  const pendingCreatedFolder = !override && createdFolder && rows.some((row) => row.kind === "folder" && row.id === createdFolder && row.item.pending);
  const createReason = !project ? "Choose a project first." : !canEdit ? "Resource creation is unavailable right now."
    : pendingCreatedFolder ? "Wait for the new folder to finish syncing." : undefined;

  return <aside className="dp-explorer" aria-label="Resource explorer">
    <div className="dp-explorer-head"><h2>Explorer</h2><div className="dp-actions">
      <ActionButton variant="quiet" id="dp-new-explorer-request" title="New request in selected folder or project root" aria-label="New request in explorer"
        onClick={() => createFromToolbar("new-request")} reason={createReason}><FilePlus size={15} /></ActionButton>
      <ActionButton variant="quiet" id="dp-new-explorer-folder" title="New folder in selected folder or project root" aria-label="New folder"
        onClick={() => createFromToolbar("new-folder")} reason={createReason}><FolderPlus size={15} /></ActionButton>
      <ActionMenu label="Explorer more actions" actions={explorerActions} />
    </div></div>
    <div className="dp-explorer-search"><SearchField label="Find requests" value={search} onChange={setSearch} shortcut="Ctrl K" /></div>
    <div className="dp-tree" ref={tree} onScroll={(event) => {
      const node = event.currentTarget;
      if (rows.length > 100) setViewport({ top: node.scrollTop, height: node.clientHeight });
    }} onFocusCapture={(event) => setFocused(event.target.closest<HTMLElement>("[data-resource-id]")?.dataset.resourceId)}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined); }}
      onClick={(event) => {
      if (event.target instanceof Element && !event.target.closest(".dp-tree-row, button, input, form, [role=menu]")) clearSelection();
    }} onDragEnd={() => setDropTarget(undefined)}
      {...(project ? destination(project.id, null) : {})}
      onKeyDown={(event) => {
        if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented || !(event.target instanceof Element) ||
            !event.currentTarget.contains(event.target) || event.target.closest("input, textarea, [contenteditable='true']")) return;
        const key = event.key.toLowerCase();
        const focused = rows.find(({ id }) => visibleIds.has(id) && `dp-resource-${id}` === document.activeElement?.id);
        const resources = focused ? chosen({ kind: focused.kind, id: focused.id }) : selection;
        if ((key === "c" || key === "x") && resources.length) {
          event.preventDefault();
          onClipboardAction(key === "c" ? "copy" : "cut", resources, null);
        } else if (key === "v") {
          event.preventDefault();
          onClipboardAction("paste", [], focused ? focused.kind === "folder" ? focused.id : focused.parentId : null);
        }
      }} onContextMenu={(event) => {
        if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target) || event.target.closest("input, form")) return;
        event.preventDefault();
        const row = event.target.closest(".dp-tree-row");
        const button = contextButton(row);
        if (row) {
          if (!button) return;
          const resource = rows.find(({ id }) => id === (row as HTMLElement).dataset.resourceId);
          if (resource && !selected.has(resource.id)) select({ kind: resource.kind, id: resource.id }, { shiftKey: false, ctrlKey: false, metaKey: false });
          if (button.getAttribute("aria-expanded") !== "true") button.click();
        } else {
          const trigger = contextTrigger.current?.querySelector<HTMLButtonElement>("button");
          if (trigger) { trigger.style.left = `${event.clientX}px`; trigger.style.top = `${event.clientY}px`; trigger.click(); }
        }
      }}>
      <div ref={contextTrigger}><ActionMenu tabIndex={-1} label="Explorer empty space actions" actions={rootActions} className="dp-context-anchor" /></div>
      {project ? <>
        <div className="dp-tree-row dp-tree-project" data-selected={override?.root || undefined} data-drop-target={dropTarget === project.id || undefined} data-editing={Boolean(projectName)}>
          {projectName ? <div className="dp-tree-resource">{projectOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Folders size={15} aria-hidden="true" /><InlineName label="Rename project" {...projectName} finishOnOutside /></div> : <>
            {disclosure(project.id, project.name, Boolean(projectOpen))}
            <button id={`dp-resource-${project.id}`} className="dp-tree-resource" type="button" aria-expanded={projectOpen}
              onClick={() => { clearSelection(true); toggleFolder(project.id); }}
              onKeyDown={(event) => {
                treeKey(event);
                if ((event.key === "ArrowRight" && !projectOpen) || (event.key === "ArrowLeft" && projectOpen)) {
                  event.preventDefault(); toggleFolder(project.id);
                }
              }}>{projectOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<Folders size={15} aria-hidden="true" />{label(project.name)}</button>
            <ActionMenu label={`Actions for ${project.name} in explorer`} actions={projectActions} />
          </>}
        </div>
        {projectOpen && inlineCreation(null, 1)}
        {renderChildren(null)}
        {projectOpen && !rows.length && !naming && <Blank title={query ? "No matching requests" : "No requests or folders yet"}
          action={(query || canEdit) && <Button variant="quiet" onClick={() => query ? setSearch("") : startNaming({ kind: "new-folder" })}>
            {query ? "Clear search" : "New folder"}</Button>}>
          {query ? "Try another name, method, or URL." : canEdit ? "Create a request or folder in this project." : "Resources added by workspace editors will appear here."}
        </Blank>}
      </> : <Blank title="Choose a project">Open a project to browse its saved requests.</Blank>}
    </div>
    {project && <div className="dp-explorer-foot"><Folder size={13} />{total.folders} {total.folders === 1 ? "folder" : "folders"}
      <span>·</span> {total.requests} {total.requests === 1 ? "request" : "requests"}</div>}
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
