/** Purpose: Edits project environments and supplies compact selection and safe variable feedback. */

import { FolderKanban, Layers, Plus, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { resolveUrl, validVariableTemplate, variableNames } from "@/engine/chaining/variableResolver";
import { SANDBOX_ORIGIN } from "@/features/playground/playground-config";
import { isSensitiveName } from "@/features/playground/sensitive-fields";
import { Button, ConfirmButton, Dropdown, EmptyState, LoadingState, Notice } from "@/features/playground/workspace-controls";
import type { useProjectEnvironments } from "./environment-client";
import { MAX_ENVIRONMENT_VARIABLES, MAX_VARIABLE_LENGTH, publicEnvironmentBindings, validateEnvironmentVariables, type EnvironmentDetails } from "./environment-data";
import { WorkspaceDialog } from "./workspace-library";
import { teamRequest, WorkspaceRequestError } from "./team-client";

type Catalog = ReturnType<typeof useProjectEnvironments>;
type VariableDraft = { localId: string; id?: string; name: string; type: "text" | "secret"; value: string; enabled: boolean; configured: boolean };
type Draft = { id?: string; name: string; revision?: string; variables: VariableDraft[] };

export function EnvironmentSelector({ catalog, manage }: { catalog: Catalog; manage: () => void }) {
  const options = [{ value: "", label: "No Environment" }, ...(catalog.data?.environments.map(({ id, name }) => ({ value: id, label: name })) ?? [])];
  return <div className="flex min-w-0 flex-wrap items-center gap-1.5">
    <Dropdown label="Environment" value={catalog.data?.activeId ?? ""} options={options} className="min-w-0 max-w-56"
      disabled={!catalog.data || catalog.choosing} onChange={(id) => { if (id !== (catalog.data?.activeId ?? "")) void catalog.choose(id); }} />
    <Button variant="quiet" onClick={manage}>Manage environments</Button>
    {!catalog.runnable && !catalog.error && <LoadingState>Loading environment…</LoadingState>}
    {catalog.error && <><p role="alert" className="basis-full text-xs text-negative">{catalog.error}</p><Button onClick={catalog.retry}>Retry</Button></>}
  </div>;
}

export function EnvironmentUrlPreview({ template, catalog }: { template: string; catalog: Catalog }) {
  if (!template.includes("{{") || !catalog.runnable) return null;
  const variables = catalog.active?.variables ?? [];
  let message: string;
  let blocked = false;
  try {
    if (!validVariableTemplate(template)) throw new Error("Use {{variableName}} for substitutions.");
    const target = new URL(resolveUrl(template, publicEnvironmentBindings(variables)));
    if (target.username || target.password) throw new Error("Remove login credentials from the URL.");
    for (const key of [...target.searchParams.keys()]) if (isSensitiveName(key)) target.searchParams.set(key, "[redacted]");
    target.hash = "";
    message = target.href;
    blocked = target.origin !== SANDBOX_ORIGIN;
  } catch (error) {
    return <p className="px-1 text-xs wrap-anywhere text-warning" role="status">{error instanceof Error ? error.message : "Check the URL variables."}</p>;
  }
  return <p className="px-1 text-xs wrap-anywhere text-secondary" role="status">Resolved URL <code className="text-accent-ink">{message}</code>
    {blocked && <span className="ml-2 text-warning">Outside the local sandbox</span>}</p>;
}

export function EnvironmentVariableFeedback({ templates, catalog }: { templates: readonly string[]; catalog: Catalog }) {
  const names = [...new Set(templates.flatMap(variableNames))];
  if (!names.length || !catalog.runnable) return null;
  const metadata = new Map(catalog.active?.variables.map((row) => [row.name, row]));
  return <ul aria-label="Variable availability" className="flex flex-wrap gap-x-3 gap-y-1 px-1 text-xs text-secondary">
    {names.map((name) => {
      const row = metadata.get(name);
      const label = !row ? "Missing" : !row.enabled ? "Disabled" : row.type === "text" ? "Resolved" : row.configured ? "Secret" : "Secret value required";
      return <li key={name} className="wrap-anywhere"><code className="text-accent-ink">{`{{${name}}}`}</code> · {label}</li>;
    })}
  </ul>;
}

function toDraft(record: EnvironmentDetails): Draft {
  return { id: record.id, name: record.name, revision: record.updatedAt, variables: record.variables.map((row) => ({ ...row, localId: row.id,
    value: row.type === "text" ? row.value : "", configured: row.type === "secret" && row.configured })) };
}

export function EnvironmentPanel({ workspaceId, projectId, projectName, catalog, readOnly, onDirty, projectCount, projectLoading, projectError, chooseProject, createProject, retryProjects, onAccessError }: {
  workspaceId?: string; projectId?: string; projectName?: string; catalog: Catalog; readOnly: boolean; onDirty: (dirty: boolean) => void;
  onAccessError?: (status: number) => void;
  projectCount?: number; projectLoading: boolean; projectError: string; chooseProject: () => void; createProject?: () => void; retryProjects: () => void;
}) {
  const title = useId();
  const [draft, setDraft] = useState<Draft>();
  const [dirty, setDirty] = useState(false);
  const [operation, setOperation] = useState<"opening" | "saving" | "deleting" | null>(null);
  const busy = operation !== null;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copying, setCopying] = useState(false);
  const setEdited = (value: boolean) => { setDirty(value); onDirty(value); };

  function panelError(problem: unknown, fallback: string) {
    if (problem instanceof WorkspaceRequestError && [401, 403].includes(problem.status)) onAccessError?.(problem.status);
    setError(problem instanceof Error ? problem.message : fallback);
  }

  function openAllowed() {
    return !dirty || window.confirm("Discard unsaved changes to this environment?");
  }

  async function open(id: string) {
    if (busy || !openAllowed()) return;
    if (!id) { setDraft(undefined); setEdited(false); return; }
    setOperation("opening");
    setError("");
    setNotice("");
    try { setDraft(toDraft(await catalog.load(id))); setEdited(false); }
    catch (problem) { panelError(problem, "Could not open the environment."); }
    finally { setOperation(null); }
  }

  function edit(next: Draft) {
    setDraft(next);
    setEdited(true);
    setNotice("");
  }

  function changeVariable(next: VariableDraft) {
    if (draft) edit({ ...draft, variables: draft.variables.map((row) => row.localId === next.localId ? next : row) });
  }

  function create() {
    if (!openAllowed()) return;
    setDraft({ name: "", variables: [] });
    setEdited(false);
    setError("");
    setNotice("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!projectId || !draft || readOnly || busy) return;
    setOperation("saving");
    setError("");
    setNotice("");
    try {
      const variables = validateEnvironmentVariables(draft.variables.map(({ id, name, type, enabled, value }) =>
        ({ id, name, type, enabled, value: type === "text" || value ? value : undefined })));
      const saved = await teamRequest<EnvironmentDetails>("environments", draft.id ? "PATCH" : "POST", {
        projectId, environmentId: draft.id, name: draft.name, revision: draft.revision, variables,
      }, undefined, workspaceId);
      catalog.remember(saved);
      setDraft(toDraft(saved));
      setEdited(false);
      setNotice("Environment saved.");
    } catch (problem) { panelError(problem, "Could not save the environment."); }
    finally { setOperation(null); }
  }

  async function remove(id: string) {
    setOperation("deleting");
    setError("");
    try {
      await teamRequest("environments", "DELETE", { projectId, environmentId: id }, undefined, workspaceId);
      catalog.forget(id);
      setDraft(undefined);
      setEdited(false);
      setNotice("Environment deleted.");
    } catch (problem) { panelError(problem, "Could not delete the environment."); }
    finally { setOperation(null); }
  }

  return <section aria-labelledby={title} className="mx-auto max-w-5xl space-y-4 pb-4">
    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
      <div className="min-w-0"><h1 id={title} className="studio-page-title">Environments</h1>
        <p className="mt-1 wrap-anywhere text-secondary">{projectName ?? "Manage variables and secrets for a project."}</p></div>
      {projectId && !readOnly && catalog.data && Boolean(catalog.data.environments.length || draft) &&
        <Button variant="primary" disabled={busy} onClick={create}><Plus size={15} aria-hidden="true" /> New environment</Button>}
    </div>
    {!projectId && (projectError ? <Notice tone="error" action={<Button onClick={retryProjects}>Retry</Button>}>{projectError}</Notice>
      : projectLoading ? <LoadingState>Loading projects…</LoadingState>
      : <EmptyState icon={<FolderKanban size={18} aria-hidden="true" />} title={projectCount ? "Choose a project" : "No projects yet"}
        action={projectCount ? <Button variant="primary" onClick={chooseProject}>View projects</Button>
          : createProject && <Button variant="primary" onClick={createProject}>Create project</Button>}>
        {projectCount ? "Open a project to see its environments." : "Environments belong to a project. A project also groups saved requests and collections."}
      </EmptyState>)}
    {catalog.error && <Notice tone="error" action={<Button onClick={catalog.retry}>Retry</Button>}>{catalog.error}</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {notice && <Notice tone="success">{notice}</Notice>}
    {projectId && !catalog.data && !catalog.error && <LoadingState>Loading environments…</LoadingState>}
    {projectId && catalog.data && !catalog.data.environments.length && !draft && !catalog.error && <EmptyState
      icon={<Layers size={18} aria-hidden="true" />} title="No environments yet"
      action={!readOnly && <Button variant="primary" onClick={create}><Plus size={15} aria-hidden="true" /> Create environment</Button>}>
      Reuse values across requests. For example, set <code>baseUrl</code> and use <code>{"{{baseUrl}}/api/products"}</code> in the request URL.
    </EmptyState>}
    {projectId && catalog.data && Boolean(catalog.data.environments.length || draft) && <div className="grid min-w-0 gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <nav aria-label="Project environments" className="min-w-0 lg:border-r lg:border-line lg:pr-3">
        {catalog.data.environments.length === 0 && <p className="text-secondary">No environments in this project.</p>}
        <ul className="flex flex-wrap gap-1 lg:grid">
          {catalog.data.environments.map((row) => <li key={row.id} className="min-w-0"><button type="button" aria-current={draft?.id === row.id ? "true" : undefined}
            disabled={busy} onClick={() => open(row.id)} className={`w-full min-w-0 rounded-md px-2 py-1.5 text-left wrap-anywhere ${draft?.id === row.id ? "bg-active text-accent-ink" : "hover:bg-hover"}`}>
            {row.name}{catalog.data?.activeId === row.id && <span className="ml-2 text-xs text-positive">Active</span>}
          </button></li>)}
        </ul>
      </nav>
      {operation === "opening" ? <LoadingState>Loading environment…</LoadingState> : draft ? <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="font-semibold">{draft.id ? "Environment configuration" : "New environment"}</h2>
          {!readOnly && draft.id && <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => { if (openAllowed()) setCopying(true); }}>Duplicate</Button>
            <ConfirmButton disabled={busy} title="Delete environment?" description="This removes its variables and clears this selection for all members."
              onConfirm={() => { if (draft.id) void remove(draft.id); }}>Delete environment</ConfirmButton></div>}</div>
        <form onSubmit={save} className="space-y-3">
          <label className="block max-w-sm font-medium">Environment name<input required maxLength={100} className="studio-control mt-1 block w-full"
            value={draft.name} readOnly={readOnly} disabled={busy} onChange={(event) => edit({ ...draft, name: event.target.value })} /></label>
          <p className="text-xs text-secondary">Reference a variable with <code className="text-accent-ink">{"{{variableName}}"}</code>. Secret values are write-only.</p>
          <div className="space-y-2">
            <div className="hidden items-center gap-2 px-1 text-xs font-medium text-secondary sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_6rem_4rem_2rem]" aria-hidden="true">
              <span>Variable</span><span>Value</span><span>Type</span><span>Enabled</span><span />
            </div>
            {draft.variables.map((row, index) => <fieldset key={row.localId} disabled={busy} className="grid min-w-0 grid-cols-2 items-center gap-2 border-b border-line pb-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_6rem_4rem_2rem]">
              <label className="min-w-0"><span className="sm:sr-only">Variable {index + 1}</span><input required maxLength={64} className="studio-control w-full font-mono" placeholder="name"
                readOnly={readOnly} value={row.name} onChange={(event) => changeVariable({ ...row, name: event.target.value })} /></label>
              <label className="min-w-0"><span className="sm:sr-only">Value {index + 1}</span><input className="studio-control w-full font-mono" maxLength={MAX_VARIABLE_LENGTH}
                type={row.type === "secret" ? "password" : "text"} autoComplete="off" readOnly={readOnly} value={row.value}
                placeholder={row.type === "secret" ? row.configured ? readOnly ? "Stored secret" : "Enter replacement" : "Value required" : ""}
                onChange={(event) => changeVariable({ ...row, value: event.target.value })} /></label>
              <label className="min-w-0"><span className="sm:sr-only" aria-hidden="true">Type {index + 1}</span><select aria-label={`Type ${index + 1}`} className="studio-control w-full" value={row.type} disabled={readOnly}
                onChange={(event) => changeVariable({ ...row, type: event.target.value === "secret" ? "secret" : "text", value: "", configured: false })}><option value="text">Text</option><option value="secret">Secret</option></select></label>
              <label className="flex items-center gap-1 sm:justify-center"><input type="checkbox" className="studio-check" checked={row.enabled} disabled={readOnly}
                onChange={(event) => changeVariable({ ...row, enabled: event.target.checked })} /><span className="sm:sr-only">Enabled {index + 1}</span></label>
              {!readOnly && <Button variant="quiet" className="w-8 px-0" aria-label={`Remove variable ${index + 1}`} onClick={() => edit({ ...draft, variables: draft.variables.filter((item) => item !== row) })}>
                <Trash2 size={14} aria-hidden="true" /></Button>}
            </fieldset>)}
            {!draft.variables.length && <p className="text-secondary">No variables defined.</p>}
          </div>
          {!readOnly && <div className="flex flex-wrap gap-2"><Button disabled={busy || draft.variables.length >= MAX_ENVIRONMENT_VARIABLES} onClick={() => edit({ ...draft, variables: [...draft.variables,
            { localId: crypto.randomUUID(), name: "", type: "text", value: "", configured: false, enabled: true }] })}>Add variable</Button>
            <Button variant="primary" type="submit" disabled={busy || !draft.name.trim() || Boolean(draft.id && !dirty)}>{operation === "saving" ? "Saving…" : "Save environment"}</Button></div>}
        </form>
      </div> : <EmptyState compact title="Select an environment">Choose an environment to review its variables.</EmptyState>}
    </div>}
    {copying && draft?.id && <WorkspaceDialog collections={[]} initialCollection="" onClose={() => setCopying(false)} dialog={{ title: "Duplicate environment", action: "Duplicate",
      name: `${draft.name.slice(0, 95)} copy`, warning: "The copy keeps text values. Set new values for its secret variables.",
      run: async (name) => {
        const copy = await teamRequest<EnvironmentDetails>("environments", "POST", { projectId, name, sourceId: draft.id }, undefined, workspaceId);
        catalog.remember(copy);
        setDraft(toDraft(copy));
        setEdited(false);
        setNotice("Environment duplicated. Configure its secret values before using them.");
      },
    }} />}
  </section>;
}
