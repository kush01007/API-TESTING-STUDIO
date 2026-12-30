/** Purpose: Edits project environments and supplies compact selection and safe variable feedback. */

import { FolderKanban, Globe2, KeyRound, Layers, Plus, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { ActionMenu } from "@/features/workbench/action-menu";
import { Blank, SearchField, SearchMatch } from "@/features/workbench/controls";
import { PageHeading } from "@/features/workbench/page-heading";
import { resolveUrl, validVariableTemplate, variableNames } from "@/engine/chaining/variableResolver";
import { SANDBOX_ORIGIN } from "@/features/playground/playground-config";
import { isSensitiveName } from "@/features/playground/sensitive-fields";
import { Button, ConfirmButton, Dropdown, EmptyState, LoadingState, Notice } from "@/features/playground/workspace-controls";
import type { useProjectEnvironments } from "./environment-client";
import { MAX_ENVIRONMENT_VARIABLES, MAX_VARIABLE_LENGTH, publicEnvironmentBindings, validateEnvironmentVariables, type EnvironmentDetails } from "./environment-data";
import { WorkspaceDialog, type WorkspaceDialogConfig } from "./workspace-library";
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

export function EnvironmentUrlPreview({ template, catalog, local }: { template: string; catalog: Catalog; local?: boolean }) {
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
    blocked = !local && target.origin !== SANDBOX_ORIGIN;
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

export function EnvironmentPanel({ workspaceId, projectId, projectName, catalog, readOnly, onDirty, projectCount, projectLoading, projectError, chooseProject, createProject, retryProjects, onAccessError, onSaving, workbench = false }: {
  workspaceId?: string; projectId?: string; projectName?: string; catalog: Catalog; readOnly: boolean; onDirty: (dirty: boolean) => void;
  onAccessError?: (status: number) => void;
  workbench?: boolean;
  onSaving?: (saving: boolean) => void;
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
  const [baseline, setBaseline] = useState<Draft>();
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<WorkspaceDialogConfig>();
  const setEdited = (value: boolean) => { setDirty(value); onDirty(value); };
  function reset(next?: Draft) {
    setDraft(next);
    setBaseline(next);
    setEdited(false);
  }

  function panelError(problem: unknown, fallback: string) {
    if (problem instanceof WorkspaceRequestError && [401, 403].includes(problem.status)) onAccessError?.(problem.status);
    setError(problem instanceof Error ? problem.message : fallback);
  }

  function openAllowed() {
    return !dirty || window.confirm("Discard unsaved changes to this environment?");
  }

  async function open(id: string, reload = false) {
    if (busy || (workbench && id === draft?.id && !reload) || !openAllowed()) return;
    if (!id) { setDraft(undefined); setEdited(false); return; }
    setOperation("opening");
    setError("");
    setNotice("");
    try { reset(toDraft(await catalog.load(id))); }
    catch (problem) { panelError(problem, "Could not open the environment."); }
    finally { setOperation(null); }
  }

  function edit(next: Draft) {
    setDraft(next);
    setEdited(!workbench || JSON.stringify(next) !== JSON.stringify(baseline));
    setNotice("");
    if (workbench) setError("");
  }

  function changeVariable(next: VariableDraft) {
    if (draft) edit({ ...draft, variables: draft.variables.map((row) => row.localId === next.localId ? next : row) });
  }

  function create() {
    if (!openAllowed()) return;
    reset({ name: "", variables: [] });
    setError("");
    setNotice("");
  }

  async function persist(next: Draft) {
    const variables = validateEnvironmentVariables(next.variables.map(({ id, name, type, enabled, value }) =>
      ({ id, name, type, enabled, value: type === "text" || value ? value : undefined })));
    const saved = await teamRequest<EnvironmentDetails>("environments", next.id ? "PATCH" : "POST", {
      projectId, environmentId: next.id, name: next.name, revision: next.revision, variables,
    }, undefined, workspaceId);
    catalog.remember(saved);
    return saved;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!projectId || !draft || readOnly || busy) return;
    setOperation("saving");
    onSaving?.(true);
    setError("");
    setNotice("");
    try {
      reset(toDraft(await persist(draft)));
      setNotice("Environment saved.");
    } catch (problem) { panelError(problem, "Could not save the environment."); }
    finally { setOperation(null); onSaving?.(false); }
  }

  async function remove(id: string, insideDialog = false) {
    setOperation("deleting");
    setError("");
    try {
      await teamRequest("environments", "DELETE", { projectId, environmentId: id }, undefined, workspaceId);
      catalog.forget(id);
      if (draft?.id === id) reset();
      setNotice("Environment deleted.");
    } catch (problem) {
      panelError(problem, "Could not delete the environment.");
      if (insideDialog) throw problem;
    }
    finally { setOperation(null); }
  }

  if (workbench) {
    const rows = catalog.data?.environments ?? [];
    const active = catalog.data?.activeId;
    const matches = rows.filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()));
    const locked = readOnly || busy;
    function changeName(mode: "create" | "rename" | "duplicate", row?: (typeof rows)[number]) {
      if (locked || ((mode !== "rename" || row?.id === draft?.id) && !openAllowed())) return;
      const action = mode === "create" ? "Create" : mode === "rename" ? "Rename" : "Duplicate";
      setDialog({
        title: mode === "create" ? "New environment" : `${action} environment`, action,
        name: mode === "duplicate" ? `${row!.name.slice(0, 95)} copy` : row?.name ?? "",
        warning: mode === "duplicate" ? "The copy keeps text values. Set new values for its secret variables." : undefined,
        run: async (name) => {
          if (mode === "rename" && name.trim() === row!.name) return;
          try {
            const saved = mode === "duplicate"
              ? await teamRequest<EnvironmentDetails>("environments", "POST", { projectId, name, sourceId: row!.id }, undefined, workspaceId)
              : await persist(mode === "rename" ? { ...toDraft(await catalog.load(row!.id)), name } : { name, variables: [] });
            if (mode === "duplicate") catalog.remember(saved);
            if (mode !== "rename" || row?.id === draft?.id || !draft) reset(toDraft(saved));
            setError("");
            setNotice(mode === "duplicate" ? "Environment duplicated. Configure its secret values before using them." : mode === "rename" ? "Environment renamed." : "Environment created.");
          } catch (problem) {
            if (problem instanceof WorkspaceRequestError && [401, 403].includes(problem.status)) onAccessError?.(problem.status);
            throw problem;
          }
        },
      });
    }
    return <div className="dp-page dp-workpage">
      <PageHeading icon={<Globe2 size={20} />} title="Environments" description={projectName ? `Variable presets for ${projectName}.` : "Environment presets belong to a project."}
        action={projectId && catalog.data && !readOnly && <Button variant="primary" disabled={busy} onClick={() => changeName("create")}><Plus size={15} />New environment</Button>} />
      {!projectId ? projectError ? <Notice tone="error" action={<Button onClick={retryProjects}>Retry</Button>}>{projectError}</Notice>
        : projectLoading ? <LoadingState>Loading projects…</LoadingState>
        : <Blank title={projectCount ? "Choose a project" : "No projects yet"} action={projectCount ? <Button onClick={chooseProject}>Browse projects</Button>
          : createProject && <Button onClick={createProject}>Create project</Button>}>Select a project to manage its variable presets.</Blank>
        : <div className="dp-workgrid dp-environment-grid">
          <aside className="dp-worknav" aria-label="Environment explorer">
            <div className="dp-pane-heading"><h2>Environment explorer</h2></div>
            <SearchField label="Find environments" value={search} onChange={setSearch} />
            {matches.map((row) => <div className="dp-manage-row" data-selected={draft?.id === row.id} key={row.id}>
              <button type="button" aria-pressed={draft?.id === row.id} disabled={busy} onClick={() => void open(row.id)}>
                <Globe2 size={14} aria-hidden="true" /><SearchMatch text={row.name} query={search} truncate />
                {dirty && draft?.id === row.id && <span className="dp-dot" aria-label="Unsaved changes" />}
                {row.id === active && <span className="dp-count">Active</span>}
              </button>
              {!readOnly && <ActionMenu label={`Actions for ${row.name}`} actions={[
                { label: "Rename", disabled: busy, run: () => changeName("rename", row) },
                { label: "Duplicate", disabled: busy, run: () => changeName("duplicate", row) },
                { label: "Delete", disabled: busy, danger: true, run: () => setDialog({
                  title: "Delete environment?",
                  warning: `Remove ${row.name} and its variables. This clears the selection for all members using it.${dirty && draft?.id === row.id ? " Unsaved variable edits will be discarded." : ""}`,
                  action: "Delete environment", danger: true, run: () => remove(row.id, true),
                }) },
              ]} />}
            </div>)}
            {search.trim() && !matches.length && <Blank icon={<Globe2 size={18} />} title="No matching environments" action={<Button onClick={() => setSearch("")}>Clear search</Button>}>Try another preset name.</Blank>}
          </aside>
          <section className="dp-workpane" aria-label="Variable editor">
            <div className="dp-pane-heading"><div><h2>{draft?.name ?? "Variables"}</h2><p>{readOnly ? "Read-only access to project variables." : "Available to requests and execution tools in this project."}</p></div>
              <div className="dp-actions">
                {dirty && <span className="dp-status" data-tone="warning" role="status">Unsaved changes</span>}
                {draft?.id && <Button disabled={busy || catalog.choosing || active === draft.id} onClick={() => void catalog.choose(draft.id!)}>{active === draft.id ? "Active environment" : "Set active"}</Button>}
                {active && <Button variant="quiet" disabled={busy || catalog.choosing} onClick={() => void catalog.choose("")}>Clear active</Button>}
              </div>
            </div>
            <form className="dp-pane-body dp-env-form" onSubmit={save}>
              {catalog.error && <Notice tone="error" action={<Button onClick={catalog.retry}>Retry</Button>}>{catalog.error}</Notice>}
              {error && <Notice tone="error" action={draft?.id && <Button disabled={busy} onClick={() => void open(draft.id!, true)}>Reload environment</Button>}>{error}</Notice>}
              {notice && <Notice tone="success">{notice}</Notice>}
              {operation === "opening" || !catalog.data && !catalog.error ? <LoadingState>Loading environment…</LoadingState>
                : draft ? <>
                <div className="dp-pane-toolbar"><h3>Variables <span className="dp-count">{draft.variables.length}</span></h3>
                  {!readOnly && <Button disabled={busy || draft.variables.length >= MAX_ENVIRONMENT_VARIABLES}
                    onClick={() => edit({ ...draft, variables: [...draft.variables, { localId: crypto.randomUUID(), name: "", type: "text", value: "", enabled: true, configured: false }] })}><Plus size={14} />Add variable</Button>}
                </div>
                {draft.variables.length ? <div className="dp-table-wrap" tabIndex={0} role="region" aria-label="Environment variables">
                  <table className="dp-table dp-variables"><thead><tr><th>Enabled</th><th>Name</th><th>Type</th><th>Value</th>{!readOnly && <th aria-label="Actions" />}</tr></thead>
                    <tbody>{draft.variables.map((row, index) => {
                      const label = row.name || `variable ${index + 1}`;
                      const patch = (change: Partial<VariableDraft>) => changeVariable({ ...row, ...change });
                      return <tr key={row.localId}>
                        <td><input type="checkbox" aria-label={`Enable ${label}`} checked={row.enabled} disabled={locked} onChange={(event) => patch({ enabled: event.target.checked })} /></td>
                        <td><input aria-label={`Variable ${index + 1} name`} className="studio-control" required maxLength={64} pattern="[A-Za-z_][A-Za-z0-9_]*"
                          value={row.name} readOnly={locked} onChange={(event) => patch({ name: event.target.value })} /></td>
                        <td><Dropdown label={`Type for ${label}`} value={row.type} disabled={locked} options={[{ value: "text", label: "Text" }, { value: "secret", label: "Secret" }]}
                          onChange={(type) => { if (type !== row.type) patch({ type, value: "", configured: false }); }} /></td>
                        <td><input aria-label={row.name === "baseUrl" ? "Base URL" : `Value for ${label}`} type={row.type === "secret" ? "password" : "text"} autoComplete="off"
                          className="studio-control" value={row.value} maxLength={MAX_VARIABLE_LENGTH} readOnly={locked}
                          placeholder={row.type === "secret" ? row.configured ? "•••••••• · Stored secret" : "Value required" : "Enter value"} onChange={(event) => patch({ value: event.target.value })} /></td>
                        {!readOnly && <td><ActionMenu label={`Variable actions for ${label}`} actions={[
                          { label: "Duplicate", disabled: busy || draft.variables.length >= MAX_ENVIRONMENT_VARIABLES, run: () => edit({ ...draft, variables: [...draft.variables, {
                            ...row, id: undefined, localId: crypto.randomUUID(), name: "", configured: false, value: row.type === "secret" ? "" : row.value,
                          }] }) },
                          { label: "Remove", danger: true, disabled: busy, run: () => edit({ ...draft, variables: draft.variables.filter((entry) => entry !== row) }) },
                        ]} /></td>}
                      </tr>;
                    })}</tbody>
                  </table>
                </div> : <Blank icon={<Globe2 size={18} />} title="No variables yet">{readOnly ? "This environment has no configured variables." : "Add a variable to reuse it in request drafts."}</Blank>}
                <p className="dp-help-line"><KeyRound size={14} />Use <code>{"{{baseUrl}}"}</code> in request URLs. Secret values are write-only.</p>
                {!readOnly && <div className="dp-pane-toolbar dp-form-footer">
                  <Button disabled={busy || !dirty} onClick={() => { if (openAllowed()) { reset(baseline); setError(""); } }}>Discard changes</Button>
                  <Button variant="primary" type="submit" disabled={busy || !dirty}>{operation === "saving" ? "Saving…" : "Save variables"}</Button>
                </div>}
              </> : catalog.data && <Blank icon={<Globe2 size={18} />} title={rows.length ? "Select an environment" : "No environments"}
                action={!rows.length && !readOnly && <Button onClick={() => changeName("create")}>New environment</Button>}>
                {rows.length ? "Choose an environment to review its variables." : "Create a preset to organize reusable variables."}
              </Blank>}
            </form>
          </section>
        </div>}
      {dialog && <WorkspaceDialog appearance="workbench" collections={[]} initialCollection={null} onClose={() => setDialog(undefined)} dialog={dialog} />}
    </div>;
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
