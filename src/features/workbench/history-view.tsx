/** Purpose: Provides a scoped execution history list with durable evidence and historical reruns. */

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { History, SlidersHorizontal, X } from "lucide-react";
import { Button, ExecutionBadge, LoadingState, Notice, TabPanel, Tabs } from "@/features/playground/workspace-controls";
import { CodeViewer } from "@/features/playground/workspace-code";
import { beginExecution } from "@/features/playground/execution-client";
import { playgroundHeaders } from "@/features/playground/playground-request-client";
import { localDay } from "@/features/workspace/history-dates";
import { emptyHistoryFilters, historyFilterQuery, type HistoryFilterState } from "@/features/workspace/history-navigation";
import { historyKinds, historyOutcomes, historyPageSize, historySource, historySources, type HistoryItem, type HistoryDetail, type HistoryLink, type HistoryPage } from "@/features/workspace/history-data";
import { teamRequest } from "@/features/workspace/team-client";
import { ActionMenu } from "./action-menu";
import { AssistantAction } from "./assistant-entry";
import { Blank, Dialog, Divider } from "./controls";
import { HistoryEvidence } from "./history-evidence";
import { DiagnosisView } from "./diagnosis";
import { ContractEvidence } from "./contract-entry";
import { ExecutionExport, ReportExport, type ExportChoice } from "./report-export";

type Project = { id: string; name: string };
type FilterState = HistoryFilterState;
const emptyFilters = emptyHistoryFilters;
const defaultHistoryWidth = 600;
type Resource = { kind: "suite" | "workflow" | "baseline"; link: HistoryLink; run: HistoryDetail };
type QueuedJob = { id: string; state: string; source: string; progress: number; cancelRequested: boolean };

const errorText = (error: unknown) => error instanceof Error ? error.message : "Could not load execution history.";

const localTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const exactTime = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "long" });

function ExecutionTime({ value }: { value: string }) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const label = localDay(date) === localDay(today) ? "Today" : localDay(date) === localDay(yesterday) ? "Yesterday" : "";
  return <time dateTime={value} title={exactTime.format(date)}>{label ? label + ", " + date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : localTime.format(date)}</time>;
}

export function HistoryView({ workspaceId, projects, initialFilters, saveFilters, canEdit, executionAvailable, openRequest, openEnvironment, initialRun }: {
  openEnvironment?: (project: string) => void;
  workspaceId: string; projects: Project[]; initialFilters: FilterState; saveFilters: (filters: FilterState) => void; canEdit: boolean; executionAvailable: boolean;
  openRequest: (project: string, request: string) => void;
  initialRun?: string;
}) {
  const [draft, setDraft] = useState(initialFilters);
  const [applied, setApplied] = useState(initialFilters);
  const filters = historyFilterQuery(applied);
  const [advanced, setAdvanced] = useState(false);
  const [advancedDraft, setAdvancedDraft] = useState(initialFilters);
  const [split, setSplit] = useState(defaultHistoryWidth);
  const [inspectorTab, setInspectorTab] = useState<"overview" | "evidence" | "diagnosis">("overview");
  const retainOffPage = useRef(Boolean(initialRun));
  const [offPage, setOffPage] = useState(Boolean(initialRun));
  const rowAction = useRef<AbortController>(null);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<{ key: string; value?: HistoryPage; error?: string }>();
  const [selected, setSelected] = useState(initialRun);
  const [queued, setQueued] = useState<QueuedJob[]>([]);
  const [cancelJob, setCancelJob] = useState<string>();
  const [details, setDetails] = useState<{ key: string; run?: HistoryDetail; error?: string }>();
  const [checked, setChecked] = useState(new Map<string, HistoryItem["kind"]>());
  const [confirmation, setConfirmation] = useState<{ ids?: string[]; cutoff?: string; query?: string }>();
  const [resource, setResource] = useState<Resource>();
  const [confirmRun, setConfirmRun] = useState(false);
  const [busy, setBusy] = useState<"delete" | "run">();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const lock = useRef(false);
  const inspector = useRef<HTMLElement>(null);
  const tracking = useRef<ReturnType<typeof beginExecution>>(null);
  const listKey = [filters, page, refresh].join("|");
  const detailKey = [selected, refresh].join("|");
  const listing = list?.key === listKey ? list : undefined;
  const detail = details?.key === detailKey ? details : undefined;
  const run = detail?.run;
  const linked = run?.suite ?? run?.workflow ?? run?.baseline ?? run?.request;
  const ciRun = run?.ciMetadata;
  const githubUrl = run?.source === "GITHUB" && ciRun?.repository && ciRun.runId &&
    /^[\w.-]+\/[\w.-]+$/.test(ciRun.repository) && /^\d{1,24}$/.test(ciRun.runId)
    ? `https://github.com/${ciRun.repository}/actions/runs/${ciRun.runId}` : undefined;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let busy = false;
    async function poll() {
      if (document.hidden) { timer = setTimeout(poll, 30_000); return; }
      try {
        const query = applied.project ? "?" + new URLSearchParams({ project: applied.project }) : "";
        const { jobs } = await teamRequest<{ jobs: QueuedJob[] }>("ci" + query, "GET", undefined, controller.signal, workspaceId);
        if (!controller.signal.aborted) { busy = jobs.some((job) => job.state === "QUEUED" || job.state === "RUNNING"); setQueued(jobs); }
      } catch { if (!controller.signal.aborted) setQueued([]); }
      finally { if (!controller.signal.aborted) timer = setTimeout(poll, busy ? 4000 : 30_000); }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [applied.project, workspaceId]);

  async function requestJobCancellation(id: string) {
    if (cancelJob) return;
    setCancelJob(id);
    try {
      await teamRequest("ci", "POST", { id }, undefined, workspaceId);
      setQueued((items) => items.map((item) => item.id === id ? { ...item, cancelRequested: true } : item));
    } catch (error) { setNotice({ text: errorText(error), error: true }); }
    finally { setCancelJob(undefined); }
  }

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(filters);
    query.set("page", String(page));
    teamRequest<HistoryPage>("history?" + query, "GET", undefined, controller.signal, workspaceId)
      .then((value) => { if (!controller.signal.aborted) {
        setList({ key: listKey, value });
        if (!retainOffPage.current) setSelected((id) => value.items.some((item) => item.id === id) ? id : undefined);
      } })
      .catch((error) => { if (!controller.signal.aborted) setList({ key: listKey, error: errorText(error) }); });
    return () => controller.abort();
  }, [filters, listKey, page, workspaceId]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    teamRequest<HistoryDetail>("history?" + new URLSearchParams({ id: selected }), "GET", undefined, controller.signal, workspaceId)
      .then((run) => { if (!controller.signal.aborted) setDetails({ key: detailKey, run }); })
      .catch((error) => { if (!controller.signal.aborted) setDetails({ key: detailKey, error: errorText(error) }); });
    return () => controller.abort();
  }, [detailKey, selected, workspaceId]);

  useEffect(() => () => { tracking.current?.abort(); rowAction.current?.abort(); }, []);

  function apply(next: FilterState) {
    try {
      historyFilterQuery(next);
      rowAction.current?.abort();
      retainOffPage.current = false;
      setOffPage(false);
      setApplied(next); setDraft(next); saveFilters(next); setPage(1); setChecked(new Map()); setNotice(undefined);
      if (list?.value && !list.value.items.some(({ id }) => id === selected)) setSelected(undefined);
      return true;
    } catch (error) { setNotice({ text: errorText(error), error: true }); return false; }
  }

  function setFilter(key: keyof FilterState, value: string) {
    setDraft((old) => ({ ...old, [key]: value, ...(key === "project" && { environment: "" }) }));
  }

  function selectExecution(id: string, offPage = false) {
    rowAction.current?.abort();
    retainOffPage.current = offPage;
    setOffPage(offPage);
    setInspectorTab("overview");
    setSelected(id);
    if (matchMedia("(max-width: 850px)").matches) {
      inspector.current?.scrollIntoView({ block: "start" });
      inspector.current?.focus({ preventScroll: true });
    }
  }

  async function remove() {
    if (!confirmation || lock.current) return;
    lock.current = true; setBusy("delete"); setNotice(undefined);
    try {
      const value = confirmation.ids ? { mode: "selected", ids: confirmation.ids }
        : { mode: "filtered", confirmed: true, cutoff: confirmation.cutoff, query: confirmation.query };
      const { deleted } = await teamRequest<{ deleted: number }>("history", "DELETE", value, undefined, workspaceId);
      setNotice({ text: `Removed ${deleted} execution${deleted === 1 ? "" : "s"}.` });
      if (!confirmation.ids || confirmation.ids.includes(selected ?? "")) setSelected(undefined);
      setChecked(new Map()); setConfirmation(undefined); setPage(1); setRefresh((value) => value + 1);
    } catch (error) { setConfirmation(undefined); setNotice({ text: errorText(error), error: true }); }
    finally { lock.current = false; setBusy(undefined); }
  }

  async function rerun(event: FormEvent) {
    event.preventDefault();
    if (!run?.canReplay || lock.current || !canEdit || !executionAvailable) return;
    lock.current = true; setBusy("run"); setConfirmRun(false); setNotice(undefined);
    const tracked = beginExecution(workspaceId);
    tracking.current = tracked;
    try {
      const response = await fetch("/api/playground/history/rerun", { method: "POST",
        headers: { ...playgroundHeaders(workspaceId), ...tracked.headers }, body: JSON.stringify({ id: run.id }), signal: tracked.signal });
      const data = await response.json();
      if (!data.runId) throw new Error(data.historyError ?? data.message ?? "The execution did not create a history record.");
      selectExecution(data.runId, true); setRefresh((value) => value + 1);
      setNotice({ text: "Historical configuration ran and created a new record." });
    } catch (error) { setNotice({ text: tracked.signal.aborted ? "Rerun cancelled." : errorText(error), error: !tracked.signal.aborted }); }
    finally { tracking.current = null; lock.current = false; setBusy(undefined); }
  }

  const rows = listing?.value?.items ?? [];
  const environments = listing?.value?.environments ?? list?.value?.environments ?? [];
  const advancedCount = Number(Boolean(applied.environment)) + Number(Boolean(applied.start || applied.end)) + Number(applied.sort !== "newest");
  const chips: { key: keyof FilterState; label: string }[] = [];
  if (applied.q) chips.push({ key: "q", label: "Search: " + applied.q });
  if (applied.project) chips.push({ key: "project", label: projects.find(({ id }) => id === applied.project)?.name ?? "Selected project" });
  if (applied.kind) chips.push({ key: "kind", label: historyKinds[applied.kind as keyof typeof historyKinds] });
  if (applied.status) chips.push({ key: "status", label: historyOutcomes[applied.status as keyof typeof historyOutcomes] });
  if (applied.source) chips.push({ key: "source", label: historySource(applied.source) });
  if (applied.environment) chips.push({ key: "environment", label: applied.environment === "none" ? "No environment" : environments.find(({ id }) => id === applied.environment)?.name ?? "Selected environment" });
  if (applied.start) chips.push({ key: "start", label: "From " + applied.start });
  if (applied.end) chips.push({ key: "end", label: "Through " + applied.end });
  if (applied.sort !== "newest") chips.push({ key: "sort", label: "Sort: " + applied.sort });
  const showInspector = offPage || Boolean(listing?.value && rows.some(({ id }) => id === selected));
  const hasEvidence = Boolean(run && (run.results.length || run.evidence && Object.values(run.evidence).some(Boolean)));
  const failed = run?.status === "FAIL" || run?.status === "ERROR" || run?.results.some((item) => item.status === "FAIL" || item.status === "ERROR");
  const exportChoices: ExportChoice[] = [];
  if (checked.size) exportChoices.push({ scope: { mode: "selected", ids: [...checked.keys()], projectId: applied.project || null },
    kinds: [...new Set(checked.values())], description: `${checked.size} selected across History pages.` });
  if (run && showInspector) exportChoices.push({ scope: { mode: "current", ids: [run.id], projectId: run.projectId },
    kinds: [run.kind], description: `${run.name} · ${run.project}` });
  if (listing?.value) exportChoices.push({ scope: { mode: "filtered", cutoff: listing.value.cutoff, query: filters },
    kinds: applied.kind ? [applied.kind as HistoryItem["kind"]] : undefined,
    description: chips.length ? chips.map(({ label }) => label).join(" · ") : "All projects, execution types and outcomes. Includes matching records across pages." });

  function check(ids: string[], value: boolean) {
    const next = new Map(checked);
    for (const { id, kind } of rows) if (ids.includes(id)) {
      if (value) next.set(id, kind); else next.delete(id);
    }
    if (next.size > 100) { setNotice({ text: "Select at most 100 executions at a time.", error: true }); return; }
    setChecked(next);
  }

  async function openAction(item: HistoryItem, action: "rerun" | "definition") {
    selectExecution(item.id);
    const controller = new AbortController();
    rowAction.current = controller;
    try {
      const result = await teamRequest<HistoryDetail>("history?" + new URLSearchParams({ id: item.id }), "GET", undefined, controller.signal, workspaceId);
      if (controller.signal.aborted) return;
      setDetails({ key: [item.id, refresh].join("|"), run: result });
      if (action === "rerun") {
        if (result.canReplay) setConfirmRun(true);
        else setNotice({ text: result.replayUnavailable ?? "This execution can no longer be rerun.", error: true });
      }
      if (action === "definition") {
        const kind = (["suite", "workflow", "baseline"] as const).find((type) => result[type]);
        if (kind && result[kind]) setResource({ kind, link: result[kind], run: result });
        else if (result.request) openRequest(result.projectId, result.request.id);
        else setNotice({ text: "The current saved definition is unavailable.", error: true });
      }
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ text: errorText(error), error: true });
    }
  }

  return <div className="dp-workpage dp-history-page">
    <header className="dp-page-heading"><div className="dp-page-title"><span className="dp-page-icon"><History size={20} /></span><div>
      <h1>Execution History</h1><p>Review recorded requests, tests, workflows and comparisons.</p>
    </div></div></header>
    <form className="dp-history-filters" aria-label="History filters" onSubmit={(event) => { event.preventDefault(); apply(draft); }}>
      <label className="dp-field">Search<input className="studio-control" type="search" value={draft.q} maxLength={100} placeholder="Name, method or URL" onChange={(event) => setFilter("q", event.target.value)} /></label>
      <label className="dp-field">Project<select className="studio-control" value={draft.project} onChange={(event) => setFilter("project", event.target.value)}>
        <option value="">All projects</option>{projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className="dp-field">Execution type<select className="studio-control" value={draft.kind} onChange={(event) => setFilter("kind", event.target.value)}>
        <option value="">All types</option>{Object.entries(historyKinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className="dp-field">Outcome<select className="studio-control" value={draft.status} onChange={(event) => setFilter("status", event.target.value)}>
        <option value="">All outcomes</option>{Object.entries(historyOutcomes).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className="dp-field">Source<select aria-label="History execution source" className="studio-control" value={draft.source ?? ""} onChange={(event) => setFilter("source", event.target.value)}>
        <option value="">All sources</option>{Object.entries(historySources).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <div className="dp-actions">
        <Button type="submit">Apply filters</Button>
        <Button aria-haspopup="dialog" onClick={() => { setAdvancedDraft(draft); setAdvanced(true); }}><SlidersHorizontal size={14} /> Advanced{advancedCount > 0 ? " (" + advancedCount + ")" : ""}</Button>
        <Button onClick={() => setRefresh((value) => value + 1)}>Refresh</Button>
        <ReportExport workspaceId={workspaceId} label="Export History" scopes={exportChoices} reason="Wait for History to load before exporting." />
      </div>
    </form>
    {chips.length > 0 && <div className="dp-history-chips" aria-label="Active filters">
      {chips.map(({ key, label }) => <Button key={key} aria-label={"Remove filter: " + label} onClick={() => apply({ ...applied,
        [key]: emptyFilters[key], ...(key === "project" && { environment: "" }) })}>{label}<X size={12} /></Button>)}
      <Button variant="quiet" onClick={() => apply(emptyFilters)}>Clear all</Button>
    </div>}
    {advanced && <Dialog title="Advanced History filters" close={() => setAdvanced(false)} restoreFocus>
      <form className="dp-history-advanced" onSubmit={(event) => { event.preventDefault(); if (apply(advancedDraft)) setAdvanced(false); }}>
        <label className="dp-field">Environment<select className="studio-control" value={advancedDraft.environment}
          onChange={(event) => setAdvancedDraft({ ...advancedDraft, environment: event.target.value })}>
          <option value="">All environments</option><option value="none">No environment</option>{environments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label className="dp-field">From<input className="studio-control" type="date" value={advancedDraft.start} onChange={(event) => setAdvancedDraft({ ...advancedDraft, start: event.target.value })} /></label>
        <label className="dp-field">Through<input className="studio-control" type="date" value={advancedDraft.end} onChange={(event) => setAdvancedDraft({ ...advancedDraft, end: event.target.value })} /></label>
        <label className="dp-field">Sort<select className="studio-control" value={advancedDraft.sort} onChange={(event) => setAdvancedDraft({ ...advancedDraft, sort: event.target.value })}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="slowest">Longest duration</option><option value="fastest">Shortest duration</option>
        </select></label>
        {notice?.error && <Notice tone="error">{notice.text}</Notice>}
        <div className="dp-dialog-actions"><Button onClick={() => setAdvancedDraft({ ...advancedDraft, environment: "", start: "", end: "", sort: "newest" })}>Reset advanced</Button>
          <Button variant="primary" type="submit">Apply filters</Button></div>
      </form>
    </Dialog>}
    {notice && <Notice tone={notice.error ? "error" : "success"}>{notice.text}</Notice>}
    {queued.length > 0 && <details className="dp-ci-queue" open><summary>CLI and GitHub Actions jobs ({queued.length})</summary>
      <div className="dp-ci-table"><table><thead><tr><th>Execution</th><th>Source</th><th>Status</th><th>Requests completed</th><th>Actions</th></tr></thead><tbody>
        {queued.map((job) => <tr key={job.id}><td><code>{job.id.slice(0, 8)}</code></td><td>{historySource(job.source)}</td>
          <td>{job.cancelRequested && job.state === "RUNNING" ? "Cancelling" : job.state[0] + job.state.slice(1).toLowerCase()}</td>
          <td>{job.progress}</td><td>{canEdit && (job.state === "QUEUED" || job.state === "RUNNING") &&
            <Button disabled={Boolean(cancelJob) || job.cancelRequested} onClick={() => void requestJobCancellation(job.id)}>Cancel</Button>}</td></tr>)}
      </tbody></table></div>
    </details>}
    {busy === "run" && <div className="dp-pane-toolbar"><LoadingState>Rerunning historical configuration…</LoadingState>
      <Button onClick={() => void tracking.current?.cancel()}>Cancel rerun</Button></div>}
    <div className="dp-workgrid dp-history-grid" style={{ "--dp-history-width": split + "px" } as CSSProperties}>
      <section className="dp-workpane" aria-label="Execution list">
        <div className="dp-pane-heading"><div><h2>Executions</h2><p>{rows.length ? ((page - 1) * historyPageSize + 1) + "–" + ((page - 1) * historyPageSize + rows.length) : "Page " + page}</p></div>
          {canEdit && <ActionMenu label="History list actions" actions={[{ label: "Delete all matching executions", danger: true,
            disabled: !rows.length || Boolean(busy), run: () => setConfirmation({ cutoff: listing?.value?.cutoff, query: filters }) }]} />}
        </div>
        {checked.size > 0 && <div className="dp-pane-toolbar dp-history-bulk">
          <span>{checked.size} selected across pages</span><Button onClick={() => setChecked(new Map())}>Clear selection</Button>
          {canEdit && <Button disabled={Boolean(busy)} onClick={() => setConfirmation({ ids: [...checked.keys()] })}>Delete selected</Button>}
        </div>}
        {!listing && <div className="dp-pane-body"><LoadingState>Loading history…</LoadingState></div>}
        {listing?.error && <div className="dp-pane-body"><Notice tone="error">{listing.error}</Notice><Button onClick={() => setRefresh((value) => value + 1)}>Retry history</Button></div>}
        {listing?.value && (rows.length ? <div className="dp-table-wrap dp-history-table" tabIndex={0}>
          <table className="dp-table"><thead><tr><th className="dp-history-select-column"><input type="checkbox" aria-label="Select all on this page" checked={rows.length > 0 && rows.every(({ id }) => checked.has(id))}
            ref={(input) => { if (input) input.indeterminate = rows.some(({ id }) => checked.has(id)) && !rows.every(({ id }) => checked.has(id)); }}
            onChange={(event) => check(rows.map(({ id }) => id), event.target.checked)} /></th>
            <th>Execution</th><th className="dp-history-outcome-column">Outcome</th><th className="dp-history-wide-column dp-history-start-column">Started</th><th className="dp-history-wide-column dp-history-duration-column">Duration</th><th className="dp-history-menu-column"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map((item) => <tr key={item.id} data-selected={selected === item.id} onClick={(event) => {
              const target = event.target;
              // Portal menu clicks bubble through React, but must not select a row.
              if (!(target instanceof Element) || !event.currentTarget.contains(target) ||
                target.closest('button,input,label,a,select,textarea,[role="button"],[role="menu"],[role="menuitem"]')) return;
              const selection = window.getSelection();
              if (selection && !selection.isCollapsed && selection.anchorNode && event.currentTarget.contains(selection.anchorNode)) return;
              selectExecution(item.id);
            }} onContextMenu={(event) => {
              const menu = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
              if (!menu) return;
              event.preventDefault();
              menu.focus();
              if (menu.getAttribute("aria-expanded") !== "true") menu.click();
            }}>
              <td><input type="checkbox" aria-label={`Select ${item.name}`} checked={checked.has(item.id)} onChange={(event) => check([item.id], event.target.checked)} /></td>
              <td><button className="dp-text-button" aria-label={item.name} aria-pressed={selected === item.id} onClick={() => selectExecution(item.id)}>{item.method && <code className="studio-method dp-history-method" data-method={item.method}>{item.method}</code>}{item.name}</button>
                {item.target && item.target !== item.name && <small className="dp-history-target" title={item.target}>{item.target}</small>}
                <small>{historyKinds[item.kind]} · {historySource(item.source)} · {item.project}{item.environment ? ` · ${item.environment}` : ""}</small>
                <small className="dp-history-narrow-meta"><ExecutionTime value={item.startedAt} /> · {item.durationMs.toFixed(1)} ms</small></td>
              <td><ExecutionBadge status={item.status} />{item.httpStatus !== null && <small>HTTP {item.httpStatus}</small>}</td>
              <td className="dp-history-wide-column"><ExecutionTime value={item.startedAt} /></td>
              <td className="dp-history-wide-column">{item.durationMs.toFixed(1)} ms</td>
              <td><ActionMenu label={"Actions for " + item.name} actions={[
                { label: "Inspect execution", run: () => selectExecution(item.id) },
                { label: "Open current definition", disabled: !item.definitionKind, reason: !item.definitionKind ? "Saved definition unavailable" : undefined,
                  run: () => void openAction(item, "definition") },
                ...(canEdit ? [{ label: "Rerun historical configuration", disabled: !executionAvailable || !item.canReplay || Boolean(busy),
                  run: () => void openAction(item, "rerun") }, { label: "Delete execution", danger: true, disabled: Boolean(busy),
                  run: () => setConfirmation({ ids: [item.id] }) }] : []),
              ]} /></td>
            </tr>)}</tbody></table></div> : <Blank icon={<History size={18} />} title="No executions match">Clear filters or run a request or test in this workspace.</Blank>)}
        <div className="dp-pane-toolbar dp-pane-footer"><Button disabled={page === 1 || !listing} onClick={() => { retainOffPage.current = false; setOffPage(false); setPage(page - 1); }}>Previous page</Button>
          <span>Page {page}{listing?.value?.hasMore ? " · More results" : ""}</span>
          <Button disabled={!listing?.value?.hasMore} onClick={() => { retainOffPage.current = false; setOffPage(false); setPage(page + 1); }}>Next page</Button></div>
      </section>
      <Divider axis="x" label="Resize History panels" value={split} min={310} max={850} onChange={setSplit} reset={() => setSplit(defaultHistoryWidth)} />
      <section className="dp-workpane" aria-label="Execution details" tabIndex={-1} ref={inspector}>
        <div className="dp-pane-heading"><div><h2>{showInspector ? run?.name ?? "Execution details" : "Execution details"}</h2>
          {run && showInspector && <p>{historyKinds[run.kind]} · {run.project} · <ExecutionTime value={run.startedAt} /> · {run.durationMs.toFixed(1)} ms</p>}</div>
          {run && showInspector && <ExecutionBadge status={run.status} />}</div>
        {(!selected || !showInspector) && <Blank icon={<History size={18} />} title="Select an execution">Open a record to inspect the retained request, response and results.</Blank>}
        {selected && !detail && <div className="dp-pane-body"><LoadingState>Loading execution…</LoadingState></div>}
        {detail?.error && <div className="dp-pane-body"><Notice tone="error">{detail.error}</Notice><Button onClick={() => setRefresh((value) => value + 1)}>Retry details</Button></div>}
        {run && showInspector && <div className="dp-pane-body dp-history-inspector">
          <div className="dp-actions">
            {canEdit && <Button variant="primary" disabled={!run.canReplay || !executionAvailable || Boolean(busy)} onClick={() => setConfirmRun(true)}>Rerun historical configuration</Button>}
            {canEdit && <Button disabled={Boolean(busy)} onClick={() => setConfirmation({ ids: [run.id] })}>Delete execution</Button>}
            <AssistantAction label="Analyze execution" projectId={run.projectId} prompt="Summarize this execution and explain any errors or failed assertions."
              attachments={() => [{ kind: "execution", id: run.id, name: run.name }]} />
            <ExecutionExport workspaceId={workspaceId} projectId={run.projectId} id={run.id} kind={run.kind} description={`${run.name} · ${run.project}`} />
          </div>
          {(!run.canReplay || !executionAvailable) && <p className="dp-help-line">{!executionAvailable ? "Execution is unavailable for this workspace." : run.replayUnavailable}</p>}
          {(hasEvidence || failed) && <Tabs label="Execution evidence" group="dp-history-evidence" value={inspectorTab}
            items={[["overview", "Overview"], ...(failed ? [["diagnosis", "Diagnosis"] as const] : []),
              ...(hasEvidence ? [["evidence", run.kind === "REGRESSION" ? "Comparison & evidence" : "Evidence & results"] as const] : [])]} onChange={setInspectorTab} />}
          <TabPanel group="dp-history-evidence" id="overview" active={inspectorTab === "overview" || !(hasEvidence || failed)} className="dp-history-overview">
          {inspectorTab === "overview" && <ContractEvidence workspaceId={workspaceId} projectId={run.projectId} run={run.id} />}
          <dl className="dp-metadata">
            <div><dt>Started</dt><dd><ExecutionTime value={run.startedAt} /></dd></div>
            <div><dt>Duration</dt><dd>{run.durationMs.toFixed(1)} ms</dd></div>
            {run.method && <div><dt>Request</dt><dd><code>{run.method} {run.target}</code></dd></div>}
            {run.httpStatus !== null && <div><dt>HTTP status</dt><dd>{run.httpStatus}</dd></div>}
            {run.actor && <div><dt>Executed by</dt><dd>{run.actor}</dd></div>}
            <div><dt>Source</dt><dd>{historySource(run.source)}</dd></div>
            {run.localDeviceName && <div><dt>Local Agent</dt><dd>{run.localDeviceName}</dd></div>}
            {run.localDeviceName && run.evidence?.privateLocal && <div><dt>Evidence</dt><dd>Response synchronization was off. Reports and diagnosis have only execution metadata and contract verdicts.</dd></div>}
            {(run.source === "SCHEDULED" || run.source === "MONITORING") && ciRun?.scheduleName && <div><dt>{run.source === "MONITORING" ? "Monitor" : "Schedule"}</dt><dd>{ciRun.scheduleName}</dd></div>}
            {(run.source === "SCHEDULED" || run.source === "MONITORING") && ciRun?.intendedAt && <div><dt>Intended execution</dt><dd><ExecutionTime value={ciRun.intendedAt} /></dd></div>}
            {ciRun?.branch && <div><dt>CI branch</dt><dd>{ciRun.branch}</dd></div>}
            {ciRun?.commit && <div><dt>CI commit</dt><dd><code>{ciRun.commit}</code></dd></div>}
            {githubUrl && <div><dt>Reported CI run</dt><dd><a href={githubUrl} target="_blank" rel="noreferrer">Open GitHub Actions run</a></dd></div>}
            <div><dt>Environment</dt><dd>{run.environment ?? "No recorded environment"}{run.environmentRevision && ` · ${new Date(run.environmentRevision).toLocaleString()}`}</dd></div>
            {run.definitionRevision && <div><dt>Linked revision</dt><dd>{run.definitionRevision}
              {linked && linked.revision !== run.definitionRevision && <small className="block text-secondary">The saved definition has changed.</small>}</dd></div>}
            {run.configurationDigest && <div><dt>Configuration</dt><dd><code title={run.configurationDigest}>{run.configurationDigest.slice(0, 16)}</code></dd></div>}
            {run.caseCount !== null && run.caseCount > 0 && <div><dt>Test cases</dt><dd>{run.caseCount}</dd></div>}
            {run.assertionCount !== null && run.assertionCount > 0 && <div><dt>Assertions</dt><dd>{run.assertionsPassed} of {run.assertionCount} passed</dd></div>}
          </dl>
          <div className="dp-actions">
            {run.request && <Button onClick={() => openRequest(run.projectId, run.request!.id)}>Open saved request</Button>}
            {(["suite", "workflow", "baseline"] as const).map((kind) => {
              const link = run[kind];
              return link && <Button key={kind} onClick={() => setResource({ kind, link, run })}>Open current {kind}</Button>;
            })}
            {run.parentRunId && <Button onClick={() => selectExecution(run.parentRunId!, true)}>Open original execution</Button>}
          </div>
          {!run.request && !run.suite && !run.workflow && !run.baseline && <p className="dp-help-line">This record has no available saved definition. It may have been deleted or never saved.</p>}
          {run.request && (run.kind === "SUITE" || run.kind === "CASE") && !run.suite && <p className="dp-help-line">The suite was a draft or its saved definition is unavailable.</p>}
          </TabPanel>
          {hasEvidence && <TabPanel group="dp-history-evidence" id="evidence" active={inspectorTab === "evidence"} className="dp-history-evidence-content"><HistoryEvidence key={run.id} run={run} /></TabPanel>}
          {failed && inspectorTab === "diagnosis" && <TabPanel group="dp-history-evidence" id="diagnosis" active>
            <DiagnosisView key={run.id} run={run} workspaceId={workspaceId} openRequest={() => openRequest(run.projectId, run.request!.id)}
              openEnvironment={run.environment && openEnvironment ? () => openEnvironment(run.projectId) : undefined}
              openRun={(id) => selectExecution(id, true)}
              rerun={canEdit && run.canReplay && executionAvailable && !busy ? () => setConfirmRun(true) : undefined}
              openDefinition={run.workflow || run.suite ? () => setResource({ kind: run.workflow ? "workflow" : "suite", link: (run.workflow ?? run.suite)!, run }) : undefined} />
          </TabPanel>}
        </div>}
      </section>
    </div>
    <p className="dp-help-line">History evidence is capped at 512 KiB per execution. Records stay until explicitly removed.</p>
    {confirmation && <Dialog title={confirmation.ids ? "Delete executions" : "Clear filtered history"} close={() => { if (busy !== "delete") setConfirmation(undefined); }} locked={busy === "delete"} restoreFocus
      description={confirmation.ids ? `Permanently delete ${confirmation.ids.length} selected execution record(s)?`
        : "Permanently delete the matching execution records completed before this page loaded? This applies across all result pages."}>
      <p>Saved requests, suites, workflows and baselines are kept.</p><div className="dp-dialog-actions">
        <Button disabled={busy === "delete"} onClick={() => setConfirmation(undefined)}>Cancel</Button>
        <Button variant="danger" disabled={busy === "delete"} onClick={() => void remove()}>{busy === "delete" ? "Deleting…" : "Delete history"}</Button>
      </div>
    </Dialog>}
    {confirmRun && <Dialog title="Rerun historical configuration" close={() => setConfirmRun(false)} restoreFocus
      description="This sends the archived inputs to the recorded API and creates a new run. If the run used an environment, its current authorized values are used.">
      <form className="dp-dialog-actions" onSubmit={rerun}><Button onClick={() => setConfirmRun(false)}>Cancel</Button><Button variant="primary" type="submit">Run historical configuration</Button></form>
    </Dialog>}
    {resource && <CurrentHistoryResource workspaceId={workspaceId} resource={resource} close={() => setResource(undefined)} />}
  </div>;
}

export function CurrentHistoryResource({ workspaceId, resource, close }: {
  workspaceId: string; resource: { kind: Resource["kind"]; link: Pick<HistoryLink, "id" | "name">; run: Pick<HistoryDetail, "projectId"> & Partial<Pick<HistoryDetail, "request">> };
  close: () => void;
}) {
  const [reply, setReply] = useState<{ definition?: unknown; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const { kind, link, run } = resource;
    const endpoint = kind === "baseline" ? "baselines" : kind === "suite" ? "automation/suites" : "automation/workflows";
    const params = new URLSearchParams({ projectId: run.projectId, id: link.id });
    if (kind === "baseline" && run.request) params.set("requestId", run.request.id);
    teamRequest<{ definition: unknown }>(endpoint + "?" + params, "GET", undefined, controller.signal, workspaceId)
      .then((item) => { if (!controller.signal.aborted) setReply(item); })
      .catch((error) => { if (!controller.signal.aborted) setReply({ error: errorText(error) }); });
    return () => controller.abort();
  }, [resource, workspaceId]);
  return <Dialog title={`Current ${resource.kind} · ${resource.link.name}`} description="This is the current saved definition. The execution record retains its original evidence." close={close} restoreFocus>
    {!reply && <LoadingState>Loading saved definition…</LoadingState>}
    {reply?.error ? <Notice tone="error">{reply.error}</Notice> : reply && <CodeViewer className="max-h-80" json text={JSON.stringify(reply.definition, null, 2)} />}
    <div className="dp-dialog-actions"><Button onClick={close}>Done</Button></div>
  </Dialog>;
}
