/** Purpose: Browses projects, collections, and saved requests and manages their dialogs. */

import { teamRequest } from "./team-client";
import { duplicateWorkspaceRequest, loadWorkspaceRequest, renameWorkspaceRequest, writeWorkspaceRequest, type RequestScope } from "./workspace-request-client";
import { ChevronRight, Folder, FolderKanban, FolderOpen, FolderPlus, Plus, RefreshCw } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { ActionMenu, Button, Dropdown, LoadingState, MethodTag, Notice } from "@/features/playground/workspace-controls";
import { OverflowLabel } from "@/features/playground/workspace-tooltip";
import { Dialog } from "@/features/workbench/controls";
import type { CollectionSummary, ProjectSummary, RequestSummary, SavedDraft, SavedRequest } from "./workspace-data";
import type { ProjectCatalog } from "./project-catalog";

export type SavedLocation = { projectId: string; collectionId: string | null; requestId: string; name: string; revision: string };
export type WorkspaceLibraryActions = {
  save: (update: boolean) => void;
  project: (project?: ProjectSummary) => void;
  deleteProject: (project: ProjectSummary) => void;
  collection: (project: ProjectSummary, collection?: CollectionSummary) => void;
};
type Resource = "projects" | "collections" | "requests";
type Scope = { projectId?: string; collectionId?: string | null; requestId?: string };
export type WorkspaceDialogConfig = { title: string; action: string; name?: string; description?: string; warning?: string; danger?: boolean;
  chooseCollection?: boolean; createWorkspace?: boolean; destinations?: { id: string; name: string }[];
  run: (name: string, description: string, collectionId: string | null, options?: { type: "PRIVATE" | "TEAM"; email: string; destination: string }) => Promise<void> };
type IdResponse = { id: string };
function collectionChoices(items: CollectionSummary[]): { id: string; name: string }[] {
  return items.flatMap(({ id, name, children }) => [{ id, name }, ...collectionChoices(children)]);
}

export function WorkspaceDialog({ dialog, collections, initialCollection, onClose, collectionLabel = "Folder", appearance }: {
  dialog: WorkspaceDialogConfig; collections: { id: string; name: string }[]; initialCollection: string | null;
  collectionLabel?: string; appearance?: "workbench"; onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [name, setName] = useState(dialog.name ?? "");
  const [description, setDescription] = useState(dialog.description ?? "");
  const [type, setType] = useState<"PRIVATE" | "TEAM">("PRIVATE");
  const [email, setEmail] = useState("");
  const [destination, setDestination] = useState(dialog.destinations?.[0]?.id ?? "");
  const [collectionId, setCollection] = useState<string | null>(initialCollection);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const workbench = appearance === "workbench";
  useEffect(() => {
    const element = modal.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setError("");
    setPending(true);
    try {
      await dialog.run(name, description, collectionId, { type, email: type === "TEAM" ? email.trim() : "", destination });
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not complete the workspace change.");
    } finally { setPending(false); }
  }
  if (workbench) {
    const fields = <>
        {dialog.destinations && <label className="dp-field">Destination workspace
          <select className="studio-control" value={destination} disabled={pending} onChange={(event) => setDestination(event.target.value)}>
            {dialog.destinations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
        {dialog.name !== undefined && <div className="dp-field">
          <label htmlFor={`${titleId}-name`}>Name</label>
          <input id={`${titleId}-name`} className="studio-control" data-initial-focus value={name} required maxLength={100}
            disabled={pending} onChange={(event) => setName(event.target.value)} />
        </div>}
        {dialog.description !== undefined && <div className="dp-field">
          <label htmlFor={`${titleId}-description`}>Description</label>
          <textarea id={`${titleId}-description`} className="studio-control" rows={3} maxLength={500}
            value={description} disabled={pending} onChange={(event) => setDescription(event.target.value)} />
        </div>}
        {dialog.createWorkspace && <fieldset className="dp-settings-form" disabled={pending}>
          <legend>Visibility</legend>
          <label className="dp-check"><input type="radio" checked={type === "PRIVATE"} onChange={() => setType("PRIVATE")} />Private · Only you can access this workspace.</label>
          <label className="dp-check"><input type="radio" checked={type === "TEAM"} onChange={() => setType("TEAM")} />Team · Invite editors and viewers to collaborate.</label>
          {type === "TEAM" && <label className="dp-field">Invite a viewer (optional)
            <input type="email" className="studio-control" maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} /></label>}
        </fieldset>}
        {dialog.chooseCollection && <div className="dp-field">{collectionLabel}
          <Dropdown label={collectionLabel} value={collectionId ?? ""} disabled={pending}
            options={[{ value: "", label: "Project root" }, ...collections.map(({ id, name }) => ({ value: id, label: name }))]}
            onChange={(id) => setCollection(id || null)} />
        </div>}
        {error && <p role="alert" className="dp-field-error">{error}</p>}
    </>;
    return <Dialog title={dialog.title} description={dialog.warning} close={() => { if (!pending) onClose(); }} locked={pending} restoreFocus>
      <form onSubmit={submit}>
        {dialog.description === undefined ? fields : <div className="dp-settings-form">{fields}</div>}
        <div className="dp-dialog-actions">
          <Button data-initial-focus={dialog.name === undefined ? "" : undefined} onClick={onClose} disabled={pending}>Cancel</Button>
          <Button type="submit" variant={dialog.danger ? "danger" : "primary"} disabled={pending}>{pending ? "Working…" : dialog.action}</Button>
        </div>
      </form>
    </Dialog>;
  }
  return createPortal(<dialog ref={modal} aria-labelledby={titleId} className="studio-dialog"
    onCancel={(event) => { event.preventDefault(); if (!pending) onClose(); }}>
    <form onSubmit={submit} className="space-y-3">
      <h2 id={titleId} className="studio-section-title">{dialog.title}</h2>
      {dialog.warning && <p className="wrap-anywhere text-secondary">{dialog.warning}</p>}
      {dialog.name !== undefined && <label className="block">Name<input autoFocus className="studio-control mt-1 block w-full"
        value={name} required maxLength={100} disabled={pending} onChange={(event) => setName(event.target.value)} /></label>}
      {dialog.description !== undefined && <label className="block">Description<textarea className="studio-control mt-1 block w-full"
        rows={3} maxLength={500} value={description} disabled={pending} onChange={(event) => setDescription(event.target.value)} /></label>}
      {dialog.chooseCollection && <fieldset disabled={pending}>
        <legend>{collectionLabel}</legend>
        <div className="mt-1 max-h-44 space-y-0.5 overflow-y-auto rounded-md border border-line p-1">
          <label className={`flex min-h-8 cursor-pointer items-center gap-2 rounded px-2 ${collectionId === null ? "bg-active text-accent-ink" : "hover:bg-hover"}`}>
            <input className="studio-check" type="radio" name="collection" value="" checked={collectionId === null}
              onChange={() => setCollection(null)} />
            <span className="min-w-0 wrap-anywhere">Project root</span>
          </label>
          {collections.map((collection) => <label key={collection.id}
            className={`flex min-h-8 cursor-pointer items-center gap-2 rounded px-2 ${collectionId === collection.id ? "bg-active text-accent-ink" : "hover:bg-hover"}`}>
            <input className="studio-check" type="radio" name="collection" value={collection.id}
              checked={collectionId === collection.id} onChange={() => setCollection(collection.id)} />
            <span className="min-w-0 wrap-anywhere">{collection.name}</span>
          </label>)}
        </div>
      </fieldset>}
      {error && <p role="alert" className="text-negative">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button autoFocus={dialog.name === undefined} onClick={onClose} disabled={pending}>Cancel</Button>
        <Button variant={dialog.danger ? "danger" : "primary"} type="submit" disabled={pending}>{pending ? "Working…" : dialog.action}</Button>
      </div>
    </form>
  </dialog>, document.body);
}

export function WorkspaceLibrary({ ref, catalog, project, active, readDraft, openRequest, savedRequest, renamed, removed, workspaceId, canEdit, openProject, newRequest }: {
  ref: Ref<WorkspaceLibraryActions>; catalog: ProjectCatalog; project?: ProjectSummary; active: SavedLocation | null;
  readDraft: () => { draft: SavedDraft; key: string };
  openRequest: (request: SavedRequest, projectId: string) => void;
  savedRequest: (location: SavedLocation, key: string, needsSecrets: boolean) => void;
  renamed: (scope: Required<Scope>, name: string, revision: string, previousRevision: string) => void;
  removed: (scope: Scope) => void;
  workspaceId?: string; canEdit: boolean;
  openProject: (id: string) => void;
  newRequest: (projectId: string, collectionId: string | null) => void;
}) {
  const [destination, setDestination] = useState("");
  const [disclosures, setDisclosures] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<WorkspaceDialogConfig | null>(null);
  const reviewRequest = useRef(openRequest);
  const work = useRef<AbortController | null>(null);
  useEffect(() => { reviewRequest.current = openRequest; }, [openRequest]);
  useEffect(() => () => work.current?.abort(), []);

  function workspaceFetch<T>(resource: Resource, method = "GET", body?: object, search = "", signal?: AbortSignal) {
    return teamRequest<T>(resource + search, method, body, signal, workspaceId);
  }

  function expand(projectId: string, collectionId?: string | null) {
    setDisclosures((current) => ({ ...current, [projectId]: true, ...(collectionId && { [collectionId]: true }) }));
    if (collectionId) setDestination(collectionId);
  }

  function save(update: boolean) {
    if (!canEdit) return;
    const location = update ? active : null;
    const targetProject = location?.projectId ?? project?.id;
    if (!targetProject) {
      throw new Error("Open a project before saving this request.");
    }
    const { draft, key } = readDraft();
    setDialog({
      title: location ? "Save changes" : "Save request", action: location ? "Save changes" : "Save request",
      name: location?.name ?? "", chooseCollection: !location,
      warning: draft.config.needsSecrets ? "Credentials are left out of the saved request. Re-enter them when you reopen it." : undefined,
      run: async (name, _, selectedCollection) => {
        const collectionId = location ? location.collectionId : selectedCollection || null;
        const { id, revision } = await writeWorkspaceRequest(workspaceId, { projectId: targetProject, collectionId, requestId: location?.requestId },
          name, draft, location?.revision);
        savedRequest({ projectId: targetProject, collectionId, requestId: id, name: name.trim(), revision }, key, draft.config.needsSecrets);
        expand(targetProject, collectionId);
        catalog.refresh();
      },
    });
  }

  function editProject(item?: ProjectSummary) {
    setDialog({
      title: item ? "Edit project" : "Create project", action: item ? "Save project" : "Create project",
      name: item?.name ?? "", description: item?.description ?? "",
      run: async (name, description) => {
        await workspaceFetch("projects", item ? "PATCH" : "POST", { projectId: item?.id, name, description });
        catalog.refresh();
      },
    });
  }

  function editCollection(item: ProjectSummary, collection?: CollectionSummary) {
    setDialog({
      title: collection ? "Rename collection" : "Create collection", action: collection ? "Rename collection" : "Create collection",
      name: collection?.name ?? "",
      run: async (name) => {
        const { id } = await workspaceFetch<IdResponse>("collections", collection ? "PATCH" : "POST", {
          projectId: item.id, collectionId: collection?.id, name,
        });
        expand(item.id, id);
        catalog.refresh();
      },
    });
  }

  function deleteResource(resource: Resource, scope: Scope, name: string) {
    const label = { projects: "project", collections: "collection", requests: "request" }[resource];
    const contents = resource === "projects" ? " This includes its collections, saved requests and environments."
      : resource === "collections" ? " This includes its saved requests." : "";
    setDialog({
      title: `Delete ${label}?`, action: `Delete ${label}`, danger: true,
      warning: `“${name}” will be permanently deleted.${contents}`,
      run: async () => {
        await workspaceFetch(resource, "DELETE", scope);
        removed(scope);
        catalog.refresh();
      },
    });
  }

  function loadRequest(scope: RequestScope, signal?: AbortSignal) {
    return loadWorkspaceRequest(workspaceId, scope, signal);
  }

  async function runRequestAction(action: (signal: AbortSignal) => Promise<void>, fallback: string) {
    if (work.current) return;
    const controller = new AbortController();
    work.current = controller;
    setBusy(true);
    setError("");
    try {
      await action(controller.signal);
    } catch (problem) {
      if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : fallback);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      work.current = null;
    }
  }

  function renameRequest(scope: RequestScope, item: RequestSummary) {
    setDialog({ title: "Rename request", action: "Rename request", name: item.name, run: async (name) => {
      const { revision, previousRevision } = await renameWorkspaceRequest(workspaceId, scope, name);
      renamed(scope, name.trim(), revision, previousRevision);
      catalog.refresh();
    } });
  }

  useImperativeHandle(ref, () => ({
    save, project: editProject, collection: editCollection,
    deleteProject: (item) => deleteResource("projects", { projectId: item.id }, item.name),
  }));

  const collections = project?.collections ?? [];
  const initialCollection = collections.find(({ id }) => id === destination)?.id ?? collections[0]?.id ?? "";

  return <section className="mt-4 min-w-0 space-y-1.5 border-t border-line pt-3" aria-label="Project Explorer">
    <div className="flex items-center justify-between gap-1 px-1">
      <h2 className="text-xs font-semibold text-secondary">Explorer</h2>
      <div className="flex items-center">
        <Button variant="quiet" className="min-h-7 px-1.5" onClick={catalog.refresh} disabled={catalog.pending}
          title="Refresh projects" aria-label="Refresh projects"><RefreshCw size={13} aria-hidden="true" /></Button>
        {canEdit && <Button variant="quiet" className="min-h-7 px-1.5" disabled={!catalog.projects} onClick={() => editProject()}
          title="Create project" aria-label="Create project"><Plus size={15} aria-hidden="true" /></Button>}
      </div>
    </div>
    {(error || catalog.error) && <Notice tone="error">{error || catalog.error}</Notice>}
    {catalog.pending && !catalog.projects && <LoadingState>Loading projects…</LoadingState>}
    {catalog.projects?.length === 0 && !catalog.error && <p className="px-1 text-xs text-secondary">No projects yet.</p>}
    <ul aria-label="Projects" className="space-y-0.5">
      {catalog.projects?.map((item) => {
        const selected = project?.id === item.id;
        const expanded = disclosures[item.id] ?? selected;
        return <li key={item.id}>
          <div className={`flex items-center rounded-md ${selected ? "bg-active text-accent-ink" : ""}`}>
            <button type="button" aria-expanded={expanded} onClick={() => setDisclosures((value) => ({ ...value, [item.id]: !expanded }))}
              className="studio-nav-item flex-1 gap-1.5 px-1.5 text-xs">
              <ChevronRight size={13} className={`shrink-0 ${expanded ? "rotate-90" : ""}`} aria-hidden="true" />
              <FolderKanban size={14} className="shrink-0" aria-hidden="true" />
              <OverflowLabel text={item.name} />
            </button>
            <ActionMenu label={`Actions for project ${item.name}`} actions={[
              { label: "Open project", run: () => openProject(item.id) },
              ...(canEdit ? [
                { label: "Create collection", run: () => editCollection(item) },
                { label: "Edit project", run: () => editProject(item) },
                { label: "Delete project", danger: true, run: () => deleteResource("projects", { projectId: item.id }, item.name) },
              ] : []),
            ]} />
          </div>
          {expanded && <ul aria-label={`Collections in ${item.name}`} className="ml-3 border-l border-line pl-1">
            {!item.collections.length && <li className="px-1.5 py-1 text-xs text-secondary">
              {canEdit ? <Button variant="quiet" className="min-h-7 px-0" onClick={() => editCollection(item)}><FolderPlus size={13} aria-hidden="true" /> Create collection</Button> : "No collections yet."}
            </li>}
            {item.collections.map((collection) => {
              const collectionOpen = disclosures[collection.id] ?? (selected && active?.collectionId === collection.id);
              const Icon = collectionOpen ? FolderOpen : Folder;
              const scope = { projectId: item.id, collectionId: collection.id };
              const create = () => { expand(item.id, collection.id); newRequest(item.id, collection.id); };
              return <li key={collection.id}>
                <div className="flex min-w-0 items-center">
                  <button type="button" className="studio-nav-item flex-1 gap-1 px-1.5 text-xs"
                    aria-expanded={collectionOpen} onClick={() => setDisclosures((value) => ({ ...value, [collection.id]: !collectionOpen }))}>
                    <ChevronRight size={12} className={`shrink-0 ${collectionOpen ? "rotate-90" : ""}`} aria-hidden="true" />
                    <Icon size={13} className="shrink-0" aria-hidden="true" /><OverflowLabel text={collection.name} />
                  </button>
                  {canEdit && <ActionMenu label={`Actions for collection ${collection.name}`} actions={[
                    { label: "New request", run: create },
                    { label: "Rename collection", run: () => editCollection(item, collection) },
                    { label: "Delete collection", danger: true, run: () => deleteResource("collections", scope, collection.name) },
                  ]} />}
                </div>
                {collectionOpen && <ul aria-label={`Requests in ${collection.name}`} className="ml-3 border-l border-line pl-1">
                  {!collection.requests.length && <li className="px-1.5 py-1 text-xs text-secondary">
                    {canEdit ? <Button variant="quiet" className="min-h-7 px-0" onClick={create}><Plus size={13} aria-hidden="true" /> New request</Button> : "No saved requests yet."}
                  </li>}
                  {collection.requests.map((request) => {
                    const requestScope = { ...scope, requestId: request.id };
                    const isCurrent = active?.requestId === request.id;
                    return <li key={request.id} className="flex items-center">
                      <button type="button" className="studio-nav-item flex-1 gap-1 px-1 text-xs" aria-current={isCurrent ? "page" : undefined}
                        disabled={busy} onClick={() => void runRequestAction(async (signal) => {
                          const loaded = await loadRequest(requestScope, signal);
                          if (!signal.aborted) reviewRequest.current(loaded, item.id);
                        }, "Could not open the saved request.")}>
                        <MethodTag method={request.method ?? "DRAFT"} /><OverflowLabel text={request.name} />
                      </button>
                      {canEdit && <ActionMenu label={`Actions for request ${request.name}`} actions={[
                        { label: "Rename request", run: () => renameRequest(requestScope, request) },
                        { label: "Duplicate request", run: () => void runRequestAction(async (signal) => {
                          await duplicateWorkspaceRequest(workspaceId, { ...scope, requestId: request.id }, signal);
                          if (!signal.aborted) catalog.refresh();
                        }, "Could not duplicate the request.") },
                        { label: "Delete request", danger: true, run: () => deleteResource("requests", requestScope, request.name) },
                      ]} />}
                    </li>;
                  })}
                </ul>}
              </li>;
            })}
          </ul>}
        </li>;
      })}
    </ul>
    {busy && <LoadingState>Working on request…</LoadingState>}
    {dialog && <WorkspaceDialog dialog={dialog} collections={collectionChoices(collections)} initialCollection={initialCollection || null} onClose={() => setDialog(null)} />}
  </section>;
}
