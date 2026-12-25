/** Purpose: Reuses the Workbench controls for scoped automation CRUD and historical evidence. */

import { ChevronRight } from "lucide-react";
import { useContext, useRef, useState } from "react";
import { Button, ConfirmButton, Dropdown, Notice } from "@/features/playground/workspace-controls";
import { CodeViewer } from "@/features/playground/workspace-code";
import { teamRequest } from "@/features/workspace/team-client";
import { WorkspaceDialog, type WorkspaceDialogConfig } from "@/features/workspace/workspace-library";
import { ActionMenu } from "./action-menu";
import { ScheduleEntryContext } from "./schedule-entry";

type Summary = { id: string; name: string; revision: string };
type History = { id: string; startedAt: string; status: string; definitionRevision?: string; evidence: unknown };
export type SavedItem<T> = Summary & { definition: T; history: History[] };
export type SavedRun = History & { results?: { details: unknown }[] };

export function AutomationLibrary<T>({ label, endpoint, workspaceId, projectId, requestId, selected, onOpen, onSaved, onClear, definition, blocked, readOnly, saveReason, canDuplicate = true }: {
  label: string; endpoint: string; workspaceId: string; projectId: string; requestId?: string; selected: SavedItem<T> | null;
  onOpen: (item: SavedItem<T>) => void; onSaved?: (item: SavedItem<T>, mode: "save" | "rename" | "refresh") => void; onClear: () => void;
  definition: () => unknown; blocked?: boolean; readOnly?: boolean; saveReason?: string; canDuplicate?: boolean;
}) {
  const [items, setItems] = useState<Summary[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<WorkspaceDialogConfig>();
  const [historical, setHistorical] = useState<SavedRun>();
  const lock = useRef(false);
  const schedule = useContext(ScheduleEntryContext);
  const scope = { projectId, ...(requestId && { requestId }) };
  function path(params: Record<string, string> = {}) {
    return `${endpoint}?${new URLSearchParams({ ...scope, ...params })}`;
  }

  async function task(run: () => Promise<void>) {
    if (lock.current || blocked) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await run(); }
    catch (error) { setError(error instanceof Error ? error.message : `Could not load the ${label} library.`); }
    finally { lock.current = false; setBusy(false); }
  }

  async function list() {
    const reply = await teamRequest<{ items: Summary[] }>(path(), "GET", undefined, undefined, workspaceId);
    setItems(reply.items);
  }

  function open(id: string) {
    if (!id) { onClear(); setHistorical(undefined); return; }
    void task(async () => {
      onOpen(await teamRequest<SavedItem<T>>(path({ id }), "GET", undefined, undefined, workspaceId));
      setNotice("");
      setHistorical(undefined);
    });
  }

  function edit(mode: "create" | "rename" | "duplicate" | "update") {
    if (blocked || readOnly || busy || ((mode === "create" || mode === "update") && saveReason)) return;
    const verb = mode === "rename" ? "Rename" : mode === "duplicate" ? "Duplicate" : "Save";
    setDialog({
      title: `${verb} ${label}`, action: verb, name: mode === "duplicate" ? `${selected?.name.slice(0, 95)} copy` : mode === "create" ? "" : selected?.name ?? "",
      run: async (name) => {
        const data = { ...scope, name,
          ...(mode === "update" || mode === "rename" ? { id: selected?.id, revision: selected?.revision } : {}),
          ...(mode === "duplicate" ? { sourceId: selected?.id } : {}),
          ...(mode === "create" || mode === "update" ? { definition: definition() } : {}),
        };
        const item = await teamRequest<SavedItem<T>>(endpoint, "POST", data, undefined, workspaceId);
        if (mode === "duplicate" || !onSaved) onOpen(item);
        else onSaved(item, mode === "rename" ? "rename" : "save");
        setHistorical(undefined);
        setItems((current) => [...(current ?? []).filter(({ id }) => id !== item.id), item].sort((a, b) => a.name.localeCompare(b.name)));
        setNotice(`${label[0].toUpperCase() + label.slice(1)} saved.`);
      },
    });
  }

  return <details className="min-w-0 rounded-md border border-line px-3 py-2" onToggle={(event) => {
    if (event.currentTarget.open && !items && !lock.current && !blocked) void task(list);
  }}>
    <summary className="dp-disclosure text-xs font-medium text-secondary"><ChevronRight size={14} />Saved {label === "test suite" ? "test suites" : `${label}s`}{selected ? ` · ${selected.name}` : ""}</summary>
    <div className="mt-2 space-y-2">
      <div className="dp-pane-toolbar">
        <Dropdown label={`Open ${label}`} value={selected?.id ?? ""} options={[
          { value: "", label: "Unsaved draft" }, ...(items ?? (selected ? [selected] : [])).map(({ id, name }) => ({ value: id, label: name })),
        ]} disabled={blocked || busy} onChange={open} />
        <div className="dp-actions">
          <Button disabled={blocked || busy} onClick={() => void task(list)}>{busy ? "Loading…" : "Refresh list"}</Button>
          {selected && <ActionMenu label="Automation integration" actions={[{ label: "CLI and CI setup", run: () => {
            const ciKind = endpoint === "automation/suites" ? "suite" : endpoint === "automation/workflows" ? "workflow" : "regression";
            const query = new URLSearchParams({ workspace: workspaceId, project: projectId, view: "settings", ciKind, ciDefinition: selected.id });
            window.open("/?" + query, "_blank", "noopener,noreferrer");
          }}, ...(schedule && !readOnly ? [{ label: `Schedule ${label}`, run: () => schedule({ kind: endpoint === "automation/suites" ? "suites" :
            endpoint === "automation/workflows" ? "workflows" : "baselines", id: selected.id, name: selected.name }) }] : [])]} />}
          {!readOnly && <>
            <Button disabled={blocked || busy || Boolean(saveReason)} title={saveReason} onClick={() => edit(selected ? "update" : "create")}>{selected ? "Save changes" : `Save ${label}`}</Button>
            {selected && <><Button disabled={blocked || busy} onClick={() => edit("rename")}>Rename</Button>
              {canDuplicate && <Button disabled={blocked || busy} onClick={() => edit("duplicate")}>Duplicate</Button>}
              <ConfirmButton disabled={blocked || busy} title={`Delete ${label}?`} description="This removes the saved item." onConfirm={() => void task(async () => {
                await teamRequest(endpoint, "DELETE", { ...scope, id: selected.id, revision: selected.revision }, undefined, workspaceId);
                setItems((rows) => rows?.filter(({ id }) => id !== selected.id));
                onClear();
                setHistorical(undefined);
                setNotice("Deleted.");
              })}>Delete</ConfirmButton></>}
          </>}
        </div>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}
      {saveReason && !readOnly && <p className="text-xs text-secondary">{saveReason}</p>}
      {selected && <div className="space-y-2">
        <div className="dp-pane-toolbar"><strong>Historical runs</strong>
          <Button disabled={busy || blocked} onClick={() => void task(async () => {
            const item = await teamRequest<SavedItem<T>>(path({ id: selected.id }), "GET", undefined, undefined, workspaceId);
            if (item.revision !== selected.revision) throw new Error("This item changed elsewhere. Reopen it to load the new revision.");
            if (onSaved) onSaved(item, "refresh");
            else onOpen(item);
          })}>Refresh history</Button></div>
        {selected.history.length ? <Dropdown label="Historical run" value={historical?.id ?? ""} disabled={busy || blocked} options={[
          { value: "", label: "Choose a run" }, ...selected.history.map((run) => ({ value: run.id, label: `${new Date(run.startedAt).toLocaleString()} · ${run.status}` })),
        ]} onChange={(id) => {
          const run = selected.history.find((run) => run.id === id);
          if (!run) { setHistorical(undefined); return; }
          void task(async () => setHistorical(await teamRequest<SavedRun>(path({ id: selected.id, runId: id }), "GET", undefined, undefined, workspaceId)));
        }} /> : <p className="text-xs text-secondary">No saved runs yet.</p>}
        {historical && <div>
          <p className="text-xs text-secondary">Historical evidence{historical.definitionRevision !== selected.revision ? " · older definition" : ""}</p>
          <CodeViewer json className="max-h-72" text={JSON.stringify(historical.results ? { summary: historical.evidence, results: historical.results.map(({ details }) => details) } : historical.evidence, null, 2)} />
        </div>}
      </div>}
    </div>
    {dialog && <WorkspaceDialog appearance="workbench" dialog={dialog} collections={[]} initialCollection={null} onClose={() => setDialog(undefined)} />}
  </details>;
}
