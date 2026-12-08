/** Purpose: Browses and edits persistent projects, collections, and saved requests in the sidebar. */

import { Copy, Folder, FolderOpen, FolderPlus, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from "react";
import { Button, Dropdown, LoadingState, MethodTag } from "@/features/playground/workspace-controls";
import type { ProjectSummary, SavedDraft, SavedRequest } from "./workspace-data";

export type SavedLocation = { projectId: string; collectionId: string; requestId: string; name: string };
export type WorkspaceLibraryActions = { save: (update: boolean) => void };
type Resource = "projects" | "collections" | "requests";
type Scope = { projectId?: string; collectionId?: string; requestId?: string };
type Dialog = { title: string; action: string; name?: string; description?: string; warning?: string;
  chooseCollection?: boolean; run: (name: string, description: string, collectionId: string) => Promise<void> };
type IdResponse = { id: string };

async function workspaceFetch<T>(resource: Resource, method = "GET", body?: object, search = "", signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/workspace/${resource}${search}`, {
    method, signal, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message ?? "Could not reach the workspace.");
  return data as T;
}

function WorkspaceDialog({ dialog, collections, initialCollection, onClose }: {
  dialog: Dialog; collections: { id: string; name: string }[]; initialCollection: string; onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(dialog.name ?? "");
  const [description, setDescription] = useState(dialog.description ?? "");
  const [collectionId, setCollection] = useState(initialCollection);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = modal.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      await dialog.run(name, description, collectionId);
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not complete the workspace change.");
    } finally { setPending(false); }
  }
  return <dialog ref={modal} aria-labelledby="library-dialog-title" className="fixed inset-0 m-auto w-[calc(100%-1.5rem)] max-w-md rounded-lg border border-control bg-raised p-4 text-foreground shadow-lg backdrop:bg-black/45"
    onCancel={(event) => { event.preventDefault(); if (!pending) onClose(); }}>
    <form onSubmit={submit} className="space-y-3">
      <h2 id="library-dialog-title" className="text-base font-semibold">{dialog.title}</h2>
      {dialog.warning && <p className="wrap-anywhere text-secondary">{dialog.warning}</p>}
      {dialog.name !== undefined && <label className="block">Name<input autoFocus className="studio-control mt-1 block w-full"
        value={name} required maxLength={100} disabled={pending} onChange={(event) => setName(event.target.value)} /></label>}
      {dialog.description !== undefined && <label className="block">Description<textarea className="studio-control mt-1 block w-full"
        rows={3} maxLength={500} value={description} disabled={pending} onChange={(event) => setDescription(event.target.value)} /></label>}
      {dialog.chooseCollection && <fieldset disabled={pending}>
        <legend>Collection</legend>
        <div className="mt-1 max-h-44 space-y-0.5 overflow-y-auto rounded-md border border-line p-1">
          {collections.map((collection) => <label key={collection.id}
            className={`flex min-h-8 cursor-pointer items-center gap-2 rounded px-2 ${collectionId === collection.id ? "bg-active text-accent-ink" : "hover:bg-hover"}`}>
            <input className="studio-check" type="radio" required name="collection" value={collection.id}
              checked={collectionId === collection.id} onChange={() => setCollection(collection.id)} />
            <span className="min-w-0 wrap-anywhere">{collection.name}</span>
          </label>)}
        </div>
      </fieldset>}
      {error && <p role="alert" className="text-negative">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button autoFocus={dialog.name === undefined} onClick={onClose} disabled={pending}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={pending}>{pending ? "Working…" : dialog.action}</Button>
      </div>
    </form>
  </dialog>;
}

export function WorkspaceLibrary({ ref, active, readDraft, openRequest, savedRequest, removed, onAvailability }: {
  ref: Ref<WorkspaceLibraryActions>; active: SavedLocation | null;
  readDraft: () => { draft: SavedDraft; key: string };
  openRequest: (request: SavedRequest, projectId: string) => void;
  savedRequest: (location: SavedLocation, key: string, needsSecrets: boolean) => void;
  removed: (scope: Scope) => void;
  onAvailability: (available: boolean) => void;
}) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [projectId, selectProject] = useState("");
  const [collectionId, selectCollection] = useState("");
  const [revision, reload] = useState(0);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const project = projects?.find((item) => item.id === projectId) ?? projects?.[0];
  const collection = project?.collections.find((item) => item.id === collectionId) ?? project?.collections[0];
  const reviewRequest = useRef(openRequest);
  useEffect(() => { reviewRequest.current = openRequest; }, [openRequest]);

  useEffect(() => {
    const controller = new AbortController();
    workspaceFetch<{ projects: ProjectSummary[] }>("projects", "GET", undefined, "", controller.signal)
      .then(({ projects }) => {
        if (controller.signal.aborted) return;
        setProjects(projects);
        setError("");
        onAvailability(true);
      }).catch((problem) => {
        if (controller.signal.aborted) return;
        setError(problem.message);
        onAvailability(false);
      });
    return () => controller.abort();
  }, [revision, onAvailability]);

  const refresh = () => reload((value) => value + 1);

  function save(update: boolean) {
    const location = update ? active : null;
    const targetProject = location?.projectId ?? project?.id;
    if (!targetProject || (!location && !collection)) {
      throw new Error("Create or select a project and collection in the sidebar before saving.");
    }
    const { draft, key } = readDraft();
    setDialog({
      title: location ? "Save changes" : "Save request", action: location ? "Save changes" : "Save request",
      name: location?.name ?? "", chooseCollection: !location,
      warning: draft.config.needsSecrets ? "Credentials are left out of the saved request. Re-enter them when you reopen it." : undefined,
      run: async (name, _, destination) => {
        const collectionId = location?.collectionId ?? destination;
        const { id } = await workspaceFetch<IdResponse>("requests", location ? "PATCH" : "POST", {
          projectId: targetProject, collectionId, requestId: location?.requestId, name, draft,
        });
        savedRequest({ projectId: targetProject, collectionId, requestId: id, name: name.trim() }, key, draft.config.needsSecrets);
        selectProject(targetProject);
        selectCollection(collectionId);
        refresh();
      },
    });
  }
  useImperativeHandle(ref, () => ({ save }));

  function editProject(update: boolean) {
    setDialog({
      title: update ? "Edit project" : "Create project", action: update ? "Save project" : "Create project",
      name: update ? project?.name ?? "" : "", description: update ? project?.description ?? "" : "",
      run: async (name, description) => {
        const { id } = await workspaceFetch<IdResponse>("projects", update ? "PATCH" : "POST", { projectId: project?.id, name, description });
        selectProject(id);
        selectCollection("");
        refresh();
      },
    });
  }

  function editCollection(update: boolean) {
    if (!project) return;
    setDialog({
      title: update ? "Rename collection" : "Create collection", action: update ? "Rename collection" : "Create collection",
      name: update ? collection?.name ?? "" : "",
      run: async (name) => {
        const { id } = await workspaceFetch<IdResponse>("collections", update ? "PATCH" : "POST", {
          projectId: project.id, collectionId: collection?.id, name,
        });
        selectCollection(id);
        refresh();
      },
    });
  }

  function deleteResource(resource: Resource, scope: Scope, name: string) {
    const label = { projects: "project", collections: "collection", requests: "request" }[resource];
    setDialog({
      title: `Delete ${label}?`, action: `Delete ${label}`,
      warning: `“${name}” will be permanently deleted.${resource === "projects" ? " This includes its collections and saved requests." : resource === "collections" ? " This includes its saved requests." : ""}`,
      run: async () => {
        await workspaceFetch(resource, "DELETE", scope);
        removed(scope);
        refresh();
      },
    });
  }

  async function loadRequest(scope: Required<Scope>) {
    setOpening(true);
    setError("");
    try {
      const request = await workspaceFetch<SavedRequest>("requests", "GET", undefined, `?${new URLSearchParams(scope)}`);
      reviewRequest.current(request, scope.projectId);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not open the saved request.");
    } finally { setOpening(false); }
  }

  async function duplicate(scope: Required<Scope>) {
    setOpening(true);
    setError("");
    try {
      await workspaceFetch("requests", "POST", { projectId: scope.projectId, collectionId: scope.collectionId, sourceId: scope.requestId });
      refresh();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not duplicate the saved request.");
    } finally { setOpening(false); }
  }

  return <section className="mt-5 min-w-0 space-y-2 border-t border-line pt-3" aria-labelledby="workspace-library-heading">
    <div className="flex items-center justify-between gap-1">
      <h2 id="workspace-library-heading" className="px-1 text-xs font-semibold text-secondary">Projects</h2>
      <div className="flex items-center">
        <Button variant="quiet" className="min-h-7 px-1.5" onClick={refresh} title="Refresh projects" aria-label="Refresh projects"><RefreshCw size={13} aria-hidden="true" /></Button>
        <Button variant="quiet" className="min-h-7 px-1.5" disabled={projects === null} onClick={() => editProject(false)} title="Create project" aria-label="Create project"><Plus size={15} aria-hidden="true" /></Button>
      </div>
    </div>
    {error && <p role="alert" className="px-1 text-xs wrap-anywhere text-negative">{error}</p>}
    {!projects && !error && <LoadingState>Loading projects…</LoadingState>}
    {projects && !projects.length && <p className="px-1 text-xs text-secondary">Create a project to organize saved requests.</p>}
    {project && <>
      <Dropdown label="Project" value={project.id} options={(projects ?? []).map(({ id, name }) => ({ value: id, label: name }))}
        className="w-full" onChange={(id) => { selectProject(id); selectCollection(""); }} />
      {project.description && <p className="px-1 text-xs wrap-anywhere text-secondary">{project.description}</p>}
      <div className="flex items-center justify-between">
        <Button variant="quiet" className="min-h-7 px-1" onClick={() => editProject(true)}><Pencil size={12} aria-hidden="true" /> Edit</Button>
        <Button variant="quiet" className="min-h-7 px-1" onClick={() => deleteResource("projects", { projectId: project.id }, project.name)}
          aria-label="Delete project" title="Delete project"><Trash2 size={13} aria-hidden="true" /></Button>
      </div>
      <div className="flex items-center justify-between border-t border-line pt-1">
        <h3 className="px-1 text-xs font-semibold text-secondary">Collections</h3>
        <Button variant="quiet" className="min-h-7 px-1.5" onClick={() => editCollection(false)} aria-label="Create collection" title="Create collection"><FolderPlus size={15} aria-hidden="true" /></Button>
      </div>
      {!collection && <p className="px-1 text-xs text-secondary">Create a collection to save requests.</p>}
      {collection && <ul className="space-y-1" aria-label="Collections">
        {project.collections.map((item) => {
          const selected = item.id === collection.id;
          const Icon = selected ? FolderOpen : Folder;
          return <li key={item.id} className="min-w-0">
            <div className={`flex min-w-0 items-center rounded-md ${selected ? "bg-active text-accent-ink" : "hover:bg-hover"}`}>
              <button type="button" className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium"
                aria-current={selected ? "true" : undefined} title={item.name} onClick={() => selectCollection(item.id)}>
                <Icon size={15} className="shrink-0" aria-hidden="true" /><span className="truncate">{item.name}</span>
              </button>
              {selected && <>
                <Button variant="quiet" className="min-h-7 px-1" onClick={() => editCollection(true)}
                  aria-label="Rename collection" title="Rename collection"><Pencil size={12} aria-hidden="true" /></Button>
                <Button variant="quiet" className="min-h-7 px-1" onClick={() => deleteResource("collections", { projectId: project.id, collectionId: item.id }, item.name)}
                  aria-label="Delete collection" title="Delete collection"><Trash2 size={13} aria-hidden="true" /></Button>
              </>}
            </div>
            {selected && <div className="ml-3 space-y-1 border-l border-line py-1 pl-1">
              {!item.requests.length && <p className="px-1 text-xs text-secondary">Saved requests will appear here.</p>}
              {item.requests.length > 0 && <ul className="space-y-1" aria-label="Saved requests">
                {item.requests.map((request) => {
                  const scope = { projectId: project.id, collectionId: item.id, requestId: request.id };
                  return <li key={request.id} className="flex min-w-0 items-center gap-0.5">
                    <button type="button" className={`flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded px-1 text-left text-xs ${active?.requestId === request.id ? "bg-active text-accent-ink" : "hover:bg-hover"}`}
                      aria-current={active?.requestId === request.id ? "true" : undefined} title={request.name} disabled={opening} onClick={() => loadRequest(scope)}>
                      <MethodTag method={request.method} /><span className="truncate">{request.name}</span>
                    </button>
                    <Button variant="quiet" className="min-h-7 px-1" onClick={() => duplicate(scope)} disabled={opening}
                      aria-label={`Duplicate ${request.name}`} title="Duplicate request"><Copy size={12} aria-hidden="true" /></Button>
                    <Button variant="quiet" className="min-h-7 px-1" onClick={() => deleteResource("requests", scope, request.name)}
                      aria-label={`Delete ${request.name}`} title="Delete request"><Trash2 size={12} aria-hidden="true" /></Button>
                  </li>;
                })}
              </ul>}
            </div>}
          </li>;
        })}
      </ul>}
    </>}
    {opening && <LoadingState>Loading request…</LoadingState>}
    {dialog && <WorkspaceDialog dialog={dialog} collections={project?.collections ?? []} initialCollection={collection?.id ?? ""} onClose={() => setDialog(null)} />}
  </section>;
}
