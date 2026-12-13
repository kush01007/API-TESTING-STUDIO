/** Purpose: Provides the searchable resource tree and open request tabs. */

import { useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, FilePlus, FileText, Folder, FolderPlus, Plus, RefreshCw, X } from "lucide-react";
import { Button, MethodTag } from "@/features/playground/workspace-controls";
import { ActionMenu, type MenuAction } from "./action-menu";
import { OverflowLabel } from "@/features/playground/workspace-tooltip";
import { ActionButton, Blank, InlineName, SearchField, SearchMatch, type NameEditor, type NameInput } from "./controls";
import { explorerSelection, visibleExplorerRows, type ExplorerDraft, type ExplorerFolder, type ExplorerProject, type ExplorerRequest, type ExplorerResourceRef } from "./explorer-tree";

export type { ExplorerResourceRef } from "./explorer-tree";
export type ExplorerNaming =
  | { kind: "new-folder"; parentCollectionId?: string }
  | { kind: "new-request"; folderId?: string }
  | { kind: "rename-folder" | "rename-request"; id: string };

const dragType = "application/x-studio-explorer";

export function Explorer<T extends ExplorerRequest>({ canEdit = true, project, active, selectionVersion, search, setSearch, collapsed, toggle,
  clickRequest, requestActions, folderActions, projectActions, projectName, renameProject, explorerActions, refresh, collapseAll,
  startNaming, naming, nameInput, commit, cancel, resourceActions, rootActions, onResourceOperation, onClipboardAction }: {
  canEdit?: boolean; project?: ExplorerProject<T>; active?: string; selectionVersion: number; search: string; setSearch: (text: string) => void;
  collapsed: Set<string>; toggle: (id: string) => void; clickRequest: (id: string) => void;
  requestActions: (request: T) => MenuAction[]; folderActions: (folder: ExplorerFolder<T>) => MenuAction[];
  projectActions: MenuAction[]; projectName: NameEditor | null; renameProject: () => void; explorerActions: MenuAction[];
  refresh: () => void; collapseAll: () => void;
  startNaming: (edit: ExplorerNaming) => void; naming: ExplorerNaming | null; nameInput: NameInput;
  commit: (name: string) => void; cancel: (restoreFocus: boolean) => void;
  resourceActions: (resources: ExplorerResourceRef[], destinationId: string | null) => MenuAction[];
  rootActions: MenuAction[];
  onResourceOperation: (operation: "move", resources: ExplorerResourceRef[], destinationId: string | null) => void;
  onClipboardAction: (operation: "cut" | "copy" | "paste", resources: ExplorerResourceRef[], destinationId: string | null) => void;
}) {
  const query = search.trim().toLowerCase();
  const [filter, setFilter] = useState({ query: "", closed: new Set<string>() });
  const [interaction, setInteraction] = useState<{ version: number; resources: ExplorerResourceRef[]; anchor?: string }>();
  const [dropTarget, setDropTarget] = useState<string>();
  const tree = useRef<HTMLDivElement>(null);
  const contextTrigger = useRef<HTMLDivElement>(null);
  const isOpen = (id: string) => query ? filter.query !== query || !filter.closed.has(id) : !collapsed.has(id);
  const rows = project ? visibleExplorerRows(project, query, isOpen) : [];
  const ordered = rows.filter((row) => row.kind === "folder" ? !row.item.pending : !row.item.draft.pending)
    .map(({ kind, id }) => ({ kind, id }));
  const visibleIds = new Set(ordered.map(({ id }) => id));
  // An editor navigation replaces Explorer selection once. Later tree clicks own it until the next navigation.
  const override = interaction?.version === selectionVersion ? interaction : undefined;
  const selection = (override?.resources ?? (active ? [{ kind: "request" as const, id: active }] : []))
    .filter(({ id }) => visibleIds.has(id));
  const selected = new Set(selection.map(({ id }) => id));

  useLayoutEffect(() => {
    if (!active) return;
    const row = document.getElementById(`dp-resource-${active}`);
    if (row && tree.current?.contains(row) && row.getClientRects().length) {
      row.scrollIntoView({ block: "nearest" });
    }
  }, [active, selectionVersion]);

  function toggleFolder(id: string) {
    if (!query) { toggle(id); return; }
    const closed = new Set(filter.query === query ? filter.closed : []);
    if (closed.has(id)) closed.delete(id); else closed.add(id);
    setFilter({ query, closed });
  }
  function select(resource: ExplorerResourceRef, event: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">) {
    const mode = event.shiftKey ? "range" : event.ctrlKey || event.metaKey ? "toggle" : "single";
    const anchor = override?.anchor ?? active;
    const resources = explorerSelection(ordered, selection, resource, mode, anchor);
    setInteraction({ version: selectionVersion, resources, anchor: mode === "range" && anchor && visibleIds.has(anchor) ? anchor : resource.id });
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
      const nodes = Array.from(tree.current?.querySelectorAll<HTMLButtonElement>("button.dp-tree-resource:enabled") ?? []);
      const current = nodes.indexOf(event.currentTarget);
      const index = event.key === "Home" ? 0 : event.key === "End" ? nodes.length - 1 :
        event.key === "ArrowDown" ? Math.min(current + 1, nodes.length - 1) : Math.max(current - 1, 0);
      nodes[index]?.focus();
    }
  }

  const style = (depth: number) => ({ "--dp-depth": depth }) as CSSProperties;
  function disclosure(id: string, name: string, open: boolean, disabled?: boolean) {
    return <button type="button" className="dp-tree-chevron"
      aria-label={`${open ? "Collapse" : "Expand"} ${name}`} aria-expanded={open}
      tabIndex={-1} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => toggleFolder(id)}>
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
    </button>;
  }
  function inlineCreation(parentId: string | null, depth: number) {
    if (naming?.kind !== "new-folder" && naming?.kind !== "new-request") return null;
    const folder = naming.kind === "new-folder";
    if ((folder ? naming.parentCollectionId ?? null : naming.folderId ?? null) !== parentId) return null;
    return <div className="dp-tree-row" style={style(depth)} data-editing="true">
      <div className="dp-tree-resource">
        {folder ? <ChevronRight size={13} /> : <FileText size={14} />}
        <InlineName label={folder ? "Folder name" : "Request name"} input={nameInput} commit={commit} cancel={cancel} />
      </div>
    </div>;
  }
  function renderRow(row: (typeof rows)[number]) {
    const { id, kind, item, depth, parentId } = row;
    const folder = kind === "folder";
    const pending = folder ? item.pending : item.draft.pending;
    const isSelected = selected.has(id) || pending && !override && active === id;
    const name = folder ? item.name : item.draft.name;
    const open = folder && isOpen(id);
    const renaming = naming?.kind === (folder ? "rename-folder" : "rename-request") && "id" in naming && naming.id === id;
    const resource = { kind, id };
    const directActions = folder ? folderActions(item) : requestActions(item);
    const operations = pending ? [] : resourceActions(chosen(resource), folder ? id : parentId);
    const requestIcon = !folder && <FileText size={14} />;
    return <div key={`${kind}:${id}`}>
      <div className={`dp-tree-row dp-tree-${kind}`} style={style(depth)} data-editing={renaming || undefined}
        data-selected={isSelected || undefined} data-drop-target={dropTarget === id || undefined}
        data-pending={pending || undefined} aria-busy={pending || undefined} data-resource-id={id}
        {...destination(id, folder ? id : parentId, !pending && !renaming)}>
        {folder && !renaming && disclosure(id, name, open, pending)}
        {renaming ? <div className="dp-tree-resource">
          {folder ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : requestIcon}
          <InlineName label={folder ? "Rename folder" : "Rename request"} input={nameInput} commit={commit} cancel={cancel} />
        </div> : <>
          <button id={`dp-resource-${id}`} className="dp-tree-resource" type="button" disabled={pending}
            aria-expanded={folder ? open : undefined} aria-pressed={Boolean(isSelected)}
            aria-current={!folder && active === id ? "true" : undefined}
            aria-label={folder ? name : `${item.draft.method ?? "Incomplete"} ${name}`}
            draggable={canEdit && !pending} onDragStart={(event) => dragStart(event, resource)}
            onClick={(event) => {
              if (!folder && !event.shiftKey && !event.ctrlKey && !event.metaKey) { clickRequest(id); return; }
              if (!select(resource, event)) return;
              toggleFolder(id);
            }}
            onKeyDown={(event) => {
              treeKey(event, resource, operations);
              if (folder && ((event.key === "ArrowRight" && !open) || (event.key === "ArrowLeft" && open))) {
                event.preventDefault(); toggleFolder(id);
              }
            }}>
            {requestIcon}{label(name)}
          </button>
          {pending ? <span className="dp-pending-indicator-slot" aria-hidden="true"><i /></span>
            : <ActionMenu compact label={`Actions for ${name}`} actions={selection.length > 1 && selected.has(id) ? operations : [...directActions, ...operations]} />}
        </>}
      </div>
      {open && inlineCreation(id, depth + 1)}
    </div>;
  }
  function counts(folders: ExplorerFolder<T>[]): { folders: number; requests: number } {
    return folders.reduce((total, folder) => {
      const inner = counts(folder.children ?? []);
      return { folders: total.folders + 1 + inner.folders, requests: total.requests + folder.requests.length + inner.requests };
    }, { folders: 0, requests: 0 });
  }
  const total = counts(project?.folders ?? []);
  const requestCount = total.requests + (project?.requests?.length ?? 0);
  const projectOpen = project && isOpen(project.id);
  const createReason = !project ? "Choose a project first." : !canEdit ? "Resource creation is unavailable right now." : undefined;

  return <aside className="dp-explorer" aria-label="Resource explorer">
    <div className="dp-explorer-head"><h2>Explorer</h2><div className="dp-actions">
      <ActionButton variant="quiet" id="dp-new-explorer-request" title="New request at project root" aria-label="New request in explorer"
        onClick={() => startNaming({ kind: "new-request" })} reason={createReason}><FilePlus size={14} /></ActionButton>
      <ActionButton variant="quiet" id="dp-new-explorer-folder" title="New folder at project root" aria-label="New folder"
        onClick={() => startNaming({ kind: "new-folder" })} reason={createReason}><FolderPlus size={14} /></ActionButton>
      <ActionButton variant="quiet" title="Refresh Explorer" aria-label="Refresh Explorer" onClick={refresh}><RefreshCw size={13} /></ActionButton>
      <ActionButton variant="quiet" title="Collapse all folders" aria-label="Collapse all folders" onClick={collapseAll}
        reason={!total.folders ? "There are no folders to collapse." : undefined}><ChevronsDownUp size={14} /></ActionButton>
      <ActionMenu compact label="Explorer more actions" actions={explorerActions} />
    </div></div>
    <div className="dp-explorer-search"><SearchField label="Find requests" value={search} onChange={setSearch} shortcut="Ctrl K" /></div>
    <div className="dp-tree" ref={tree} onDragEnd={() => setDropTarget(undefined)}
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
      <div ref={contextTrigger}><ActionMenu compact tabIndex={-1} label="Explorer empty space actions" actions={rootActions} className="dp-context-anchor" /></div>
      {project ? <>
        <div className="dp-tree-row dp-tree-project" data-drop-target={dropTarget === project.id || undefined} data-editing={Boolean(projectName)}>
          {projectName ? <div className="dp-tree-resource"><InlineName label="Rename project" {...projectName} /></div> : <>
            {disclosure(project.id, project.name, Boolean(projectOpen))}
            <button id={`dp-resource-${project.id}`} className="dp-tree-resource" type="button" aria-expanded={projectOpen}
              onClick={() => toggleFolder(project.id)}
              onKeyDown={(event) => {
                treeKey(event);
                if ((event.key === "ArrowRight" && !projectOpen) || (event.key === "ArrowLeft" && projectOpen)) {
                  event.preventDefault(); toggleFolder(project.id);
                }
              }}>{label(project.name)}</button>
            <ActionMenu compact label={`Actions for ${project.name} in explorer`} actions={projectActions} />
          </>}
        </div>
        {projectOpen && inlineCreation(null, 1)}
        {rows.map(renderRow)}
        {projectOpen && !rows.length && !naming && <Blank title={query ? "No matching requests" : "No requests or folders yet"}
          action={(query || canEdit) && <Button variant="quiet" onClick={() => query ? setSearch("") : startNaming({ kind: "new-folder" })}>
            {query ? "Clear search" : "New folder"}</Button>}>
          {query ? "Try another name, method, or URL." : canEdit ? "Create a request or folder in this project." : "Resources added by workspace editors will appear here."}
        </Blank>}
      </> : <Blank title="Choose a project">Open a project to browse its saved requests.</Blank>}
    </div>
    {project && <div className="dp-explorer-foot"><Folder size={13} />{total.folders} {total.folders === 1 ? "folder" : "folders"}
      <span>·</span> {requestCount} {requestCount === 1 ? "request" : "requests"}</div>}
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
