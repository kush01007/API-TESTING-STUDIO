/** Purpose: Renders project health, incidents, check evidence and monitor configuration. */

import dynamic from "next/dynamic";
import { useEffect, useState, type FormEvent } from "react";
import { Activity, Plus } from "lucide-react";
import { Button, LoadingState, Notice, StatusBadge } from "@/features/playground/workspace-controls";
import { JsonEditor, parseJson } from "@/features/playground/workspace-code";
import { HTTP_METHODS } from "@/features/playground/playground-config";
import { healthLabels, type HealthOutcome, type HealthState, type MonitorDetail, type MonitorRange, type MonitorSummary } from "@/features/workspace/monitor-data";
import { teamRequest } from "@/features/workspace/team-client";
import { ActionMenu, type MenuAction } from "./action-menu";
import { Blank, Dialog, SearchField } from "./controls";

const Latency = dynamic(() => import("./analytics-charts").then(({ MonitorLatencyChart }) => MonitorLatencyChart), { ssr: false });
type Listing = { items: MonitorSummary[]; count: number; pageSize: number; workerReady: boolean; operational: number; degraded: number; down: number; other: number };
type Target = { id: string; name: string };
type Command = "pause" | "resume" | "check" | "cancel" | "delete" | "duplicate";
type MonitorMutation = Record<string, unknown> & { action: string };
type Catalog = { requests: Target[]; environments: Target[]; minimum: number; owner: boolean };
const label: Record<HealthOutcome, string> = { PASS: "Passed", SLOW: "Degraded", FAIL: "Failed", UNKNOWN: "Unknown", MAINTENANCE: "Maintenance", CANCELLED: "Cancelled" };
const timestamp = (value: string | null | undefined) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const duration = (ms: number | null | undefined) => ms == null ? "—" : `${number.format(ms)} ms`;
const elapsed = (ms: number) => ms < 60_000 ? `${Math.floor(ms / 1000)}s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m` :
  `${Math.floor(ms / 3_600_000)}h ${Math.floor(ms / 60_000) % 60}m`;
const rate = (value: number | null) => value == null ? "—" : `${number.format(value)}%`;
const errorText = (error: unknown) => error instanceof Error ? error.message : "Monitoring is unavailable.";
const pendingState = (state: string) => state === "QUEUED" || state === "RUNNING";

function HealthBadge({ state }: { state: HealthState }) {
  const tone = state === "OPERATIONAL" ? "positive" : state === "DOWN" ? "negative" : state === "DEGRADED" ? "warning" : "neutral";
  return <StatusBadge tone={tone}>{healthLabels[state]}</StatusBadge>;
}

function Timeline({ checks, expanded = false }: { checks: MonitorSummary["timeline"]; expanded?: boolean }) {
  if (!checks.length) return <span className="text-muted">No observations</span>;
  return <span role="group" aria-label={expanded ? "Availability timeline" : "Recent checks"} className="dp-monitor-timeline" data-expanded={expanded}>
    {checks.map(({ at, outcome }, index) => <span key={at + index} data-outcome={outcome} role="img" title={`${timestamp(at)} · ${label[outcome]}`}
      aria-label={`${timestamp(at)} · ${label[outcome]}`} />)}
  </span>;
}

export function MonitoringView({ workspaceId, projectId, canEdit, owner, initialTarget, consumeTarget, openRun, selectedId, configureAlert }: {
  selectedId?: string; configureAlert?: (target: { id: string; name: string; projectId: string }) => void;
  workspaceId: string; projectId: string; canEdit: boolean; owner: boolean; initialTarget?: Target; consumeTarget: () => void; openRun: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(selectedId ?? "");
  const [range, setRange] = useState<MonitorRange>(24);
  const [checksPage, setChecksPage] = useState(1);
  const [incidentsPage, setIncidentsPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [listing, setListing] = useState<Listing>();
  const [loaded, setLoaded] = useState<MonitorDetail>();
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<"create" | "edit">();
  const [confirmation, setConfirmation] = useState<{ command: Command; row: MonitorSummary; runId?: string }>();
  const [rename, setRename] = useState<MonitorSummary>();
  const [name, setName] = useState("");
  const detail = loaded?.monitor.id === selected ? loaded : undefined;
  const running = Boolean(detail?.checks.some(({ state }) => pendingState(state)));

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ project: projectId, q: search, status, page: String(page) });
    const timer = setTimeout(() => {
      teamRequest<Listing>(`monitors?${params}`, "GET", undefined, controller.signal, workspaceId).then((result) => {
        if (!controller.signal.aborted) { setListing(result); setListError(""); }
      }).catch((cause) => { if (!controller.signal.aborted) setListError(errorText(cause)); });
    }, search ? 170 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [workspaceId, projectId, search, page, status, revision]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ project: projectId, id: selected, hours: String(range), page: String(checksPage), incidents: String(incidentsPage) });
    teamRequest<MonitorDetail>(`monitors?${params}`, "GET", undefined, controller.signal, workspaceId).then((result) => {
      if (!controller.signal.aborted) { setLoaded(result); setDetailError(""); }
    }).catch((cause) => { if (!controller.signal.aborted) setDetailError(errorText(cause)); });
    return () => controller.abort();
  }, [workspaceId, projectId, selected, range, checksPage, incidentsPage, revision]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden && !busy) refresh((value) => value + 1); }, running ? 3000 : 16_000);
    return () => clearInterval(timer);
  }, [running, busy]);

  function open(id: string, scroll = false) {
    setSelected(id); setChecksPage(1); setIncidentsPage(1); setDetailError("");
    if (scroll && matchMedia("(max-width: 1080px)").matches) requestAnimationFrame(() => document.getElementById("dp-monitor-detail")?.scrollIntoView({ block: "nearest" }));
  }
  async function write(data: MonitorMutation) {
    if (busy) return;
    setBusy(true); setError(""); setNote("");
    try {
      const result = await teamRequest<{ id: string; deleted?: boolean }>("monitors", "POST", { projectId, ...data }, undefined, workspaceId);
      if (result.deleted) { if (result.id === selected) setSelected(""); setNote("Monitor removed. Historical results remain available."); }
      else { open(result.id); if (data.action === "check") setNote("Health check queued."); }
      setForm(undefined); consumeTarget(); setConfirmation(undefined); setRename(undefined); refresh((value) => value + 1);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  function command(action: Command, row: MonitorSummary, runId?: string) {
    if (action === "delete" || action === "cancel" || row.allowWrites && (action === "check" || action === "resume")) {
      setConfirmation({ command: action, row, runId }); setError(""); return;
    }
    void write({ action, id: row.id, revision: row.revision, ...(action === "check" && { operation: crypto.randomUUID() }) });
  }
  function options(row: MonitorSummary): MenuAction[] {
    const locked = busy || row.allowWrites && !owner;
    return [
      { label: "Edit monitor", disabled: locked, run: () => { open(row.id); setForm("edit"); setError(""); } },
      ...(owner && configureAlert ? [{ label: "Configure alerts", run: () => configureAlert({ id: row.id, name: row.name, projectId }) }] : []),
      { label: "Rename monitor", disabled: locked, run: () => { setRename(row); setName(row.name); setError(""); } },
      { label: "Check now", disabled: locked || !listing?.workerReady || row.state === "MAINTENANCE", run: () => command("check", row) },
      { label: row.paused ? "Resume" : "Pause", disabled: row.paused ? locked : busy, run: () => command(row.paused ? "resume" : "pause", row) },
      { label: "Duplicate", disabled: locked, run: () => command("duplicate", row) },
      { label: "Delete monitor", disabled: locked, danger: true, separator: true, run: () => command("delete", row) },
    ];
  }
  const editor = form || initialTarget && "create";
  return <div className="dp-page dp-schedules-page dp-monitor-page">
    <header className="dp-page-heading"><div className="dp-page-title"><span className="dp-page-icon"><Activity size={19} /></span>
      <div><h1>Monitoring</h1><p>Track API availability and investigate incidents.</p></div></div>
      {canEdit && <Button variant="primary" onClick={() => { setForm("create"); setError(""); }}><Plus size={15} />Create monitor</Button>}</header>
    {listing && <div className="dp-schedule-metrics" aria-label="Health summary">
      <span>Operational <strong>{listing.operational}</strong></span><span>Degraded <strong>{listing.degraded}</strong></span>
      <span>Down <strong>{listing.down}</strong></span><span>Other <strong>{listing.other}</strong></span></div>}
    {listing && !listing.workerReady && <Notice>No execution worker is ready. Overdue health observations become unknown.</Notice>}
    {note && <p className="dp-help-line" role="status">{note}</p>}
    {!editor && !confirmation && !rename && error && <Notice tone="error">{error}</Notice>}
    <div className="dp-schedule-grid dp-monitor-grid">
      <section className="dp-workpane" aria-label="Project monitors">
        <div className="dp-pane-toolbar dp-schedule-filters">
          <SearchField label="Find monitors" value={search} onChange={(value) => { setPage(1); setSearch(value); }} />
          <select className="studio-control" aria-label="Monitor health" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}>
            <option value="">All health states</option>{Object.entries(healthLabels).map(([id, title]) => <option key={id} value={id}>{title}</option>)}<option value="ARCHIVED">Archived</option></select>
          <Button onClick={() => refresh((value) => value + 1)}>Refresh</Button>
        </div>
        {listError && <Notice tone="error" action={<Button onClick={() => refresh((value) => value + 1)}>Retry</Button>}>{listError}</Notice>}
        {!listing && !listError && <div className="dp-pane-body"><LoadingState>Loading monitors…</LoadingState></div>}
        {listing && (listing.items.length ? <div className="dp-table-wrap"><table className="dp-table dp-schedule-table dp-monitor-table"><thead><tr>
          <th>Monitor</th><th>Health</th><th className="dp-schedule-wide">Last check</th><th className="dp-schedule-wide">Next check</th><th>Uptime (24h)</th><th><span className="sr-only">Actions</span></th>
        </tr></thead><tbody>{listing.items.map((row) => <tr key={row.id} data-selected={selected === row.id} onClick={() => open(row.id, true)}>
          <td><button className="dp-text-button" aria-pressed={selected === row.id} type="button" onClick={(event) => { event.stopPropagation(); open(row.id, true); }}>{row.name}</button>
            <small title={row.endpoint}>{row.endpoint}</small></td>
          <td><HealthBadge state={row.state} /><small>{duration(row.last?.responseMs)}</small></td>
          <td className="dp-schedule-wide">{timestamp(row.last?.finishedAt)}</td><td className="dp-schedule-wide">{timestamp(row.nextRunAt)}</td>
          <td>{rate(row.uptime)}<Timeline checks={row.timeline} /></td>
          <td onClick={(event) => event.stopPropagation()}>{canEdit && status !== "ARCHIVED" && <ActionMenu label={`Actions for ${row.name}`} actions={options(row)} />}</td>
        </tr>)}</tbody></table></div> : <Blank icon={<Activity size={18} />} title={search || status ? "No matching monitors" : "No monitors yet"}>
          {search || status ? "Change the search or health filter." : "Create a monitor from a saved request or a standalone HTTP check."}</Blank>)}
        {listing && listing.count > listing.pageSize && <div className="dp-pane-toolbar dp-pane-footer"><Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous page</Button>
          <span>Page {page}</span><Button disabled={page * listing.pageSize >= listing.count} onClick={() => setPage(page + 1)}>Next page</Button></div>}
      </section>
      <section className="dp-workpane" id="dp-monitor-detail" aria-label="Monitor details">
        <div className="dp-pane-heading"><div><h2>{detail?.monitor.name ?? "Monitor details"}</h2>{detail && <p>{detail.monitor.endpoint}</p>}</div>
          {detail && <HealthBadge state={detail.monitor.state} />}</div>
        {!selected && <Blank icon={<Activity size={18} />} title="Select a monitor">Open a monitor to view response times, incidents and checks.</Blank>}
        {selected && !detail && !detailError && <div className="dp-pane-body"><LoadingState>Loading monitor…</LoadingState></div>}
        {detailError && <Notice tone="error" action={<Button onClick={() => refresh((value) => value + 1)}>Retry</Button>}>{detailError}</Notice>}
        {detail && <div className="dp-pane-body dp-schedule-detail">
          <div className="dp-actions">
            {canEdit && !detail.monitor.archived && <><Button variant="primary" disabled={busy || running || !listing?.workerReady || detail.monitor.state === "MAINTENANCE" || detail.monitor.allowWrites && !owner}
              onClick={() => command("check", detail.monitor)}>Check now</Button>
              <Button disabled={busy || detail.monitor.paused && detail.monitor.allowWrites && !owner} onClick={() => command(detail.monitor.paused ? "resume" : "pause", detail.monitor)}>{detail.monitor.paused ? "Resume" : "Pause"}</Button>
              <ActionMenu label="Monitor options" actions={options(detail.monitor)} /></>}
            <select aria-label="Monitoring date range" className="studio-control" value={range} onChange={(event) => { setRange(Number(event.target.value) as MonitorRange); setChecksPage(1); setIncidentsPage(1); }}>
              <option value="24">Last 24 hours</option><option value="168">Last 7 days</option><option value="720">Last 30 days</option></select>
          </div>
          <dl className="dp-monitor-metrics">
            <div><dt>Uptime</dt><dd>{rate(detail.monitor.uptime)}</dd></div><div><dt>Observed downtime</dt><dd>{detail.monitor.uptime === null ? "—" : elapsed(detail.metrics.downtimeMs)}</dd></div>
            <div><dt>Successful / failed</dt><dd>{detail.metrics.successes} / {detail.metrics.failures}</dd></div>
            <div><dt>Unknown / maintenance</dt><dd>{detail.metrics.unknown} / {detail.metrics.maintenance}</dd></div>
          </dl>
          <div className="dp-monitor-graph"><h3>Response time</h3>
            {detail.trend.some(({ ms }) => ms !== null) ? <Latency rows={detail.trend} /> : <p className="dp-help-line">No measured responses in this range.</p>}
            <dl className="dp-monitor-metrics">{([['Average', detail.metrics.average], ['Min', detail.metrics.min], ['Max', detail.metrics.max],
              ['P50', detail.metrics.p50], ['P95', detail.metrics.p95], ['P99', detail.metrics.p99]] as const).map(([title, value]) => <div key={title}><dt>{title}</dt><dd>{duration(value)}</dd></div>)}</dl>
          </div>
          <div><h3>Availability timeline</h3><Timeline expanded checks={detail.monitor.timeline} /></div>
          <details><summary>Configuration and maintenance</summary><dl className="dp-metadata">
            <div><dt>Interval</dt><dd>{detail.monitor.intervalMinutes} min</dd></div><div><dt>Timeout</dt><dd>{duration(detail.configuration.timeoutMs)}</dd></div>
            <div><dt>Expected HTTP</dt><dd>{detail.configuration.checks.statuses.join(", ")}</dd></div><div><dt>Latency threshold</dt><dd>{duration(detail.configuration.latencyMs)}</dd></div>
            <div><dt>Failure / recovery thresholds</dt><dd>{detail.configuration.failureLimit} / {detail.configuration.recoveryLimit}</dd></div>
            <div><dt>Environment</dt><dd>{detail.configuration.environmentName ?? "None"}</dd></div>
            <div><dt>Maintenance</dt><dd>{detail.monitor.maintenanceFrom ? `${timestamp(detail.monitor.maintenanceFrom)} – ${timestamp(detail.monitor.maintenanceTo)}` : "None"}</dd></div>
            <div><dt>Last check</dt><dd>{timestamp(detail.monitor.last?.finishedAt)}</dd></div><div><dt>Next check</dt><dd>{timestamp(detail.monitor.nextRunAt)}</dd></div>
            <div><dt>HTTPS certificate expiry</dt><dd>{timestamp(detail.monitor.certificateExpiresAt)}</dd></div>
          </dl></details>
          <h3>Incidents</h3><p className="dp-help-line">{detail.metrics.activeIncidents} active · {detail.metrics.resolvedIncidents} closed in range · {detail.monitor.failures} consecutive failures</p>
          {detail.incidents.length ? <ul className="dp-monitor-incidents">{detail.incidents.map((incident) => <li key={incident.id}>
            <strong>{incident.resolvedAt ? incident.resolution === "RECOVERED" ? "Recovered" : "Closed" : "Ongoing outage"}</strong> <small>{elapsed(incident.durationMs)}</small>
            <p>{incident.reason}</p><small>Opened {timestamp(incident.openedAt)}{incident.resolvedAt && ` · Closed ${timestamp(incident.resolvedAt)}`}</small>
          </li>)}</ul> : <p className="dp-help-line">No incidents in this range.</p>}
          {(incidentsPage > 1 || detail.hasMoreIncidents) && <div className="dp-actions"><Button disabled={incidentsPage === 1} onClick={() => setIncidentsPage(incidentsPage - 1)}>Previous incidents</Button>
            <Button disabled={!detail.hasMoreIncidents} onClick={() => setIncidentsPage(incidentsPage + 1)}>Next incidents</Button></div>}
          {detail.retained && <details><summary>Daily summaries since {detail.retained.since.slice(0, 10)} UTC</summary>
            <dl className="dp-monitor-metrics">
              <div><dt>Uptime</dt><dd>{rate(detail.retained.uptime)}</dd></div>
              <div><dt>Successful / failed</dt><dd>{detail.retained.successes} / {detail.retained.failures}</dd></div>
              <div><dt>Unknown / maintenance</dt><dd>{detail.retained.unknown} / {detail.retained.maintenance}</dd></div>
              <div><dt>Average</dt><dd>{duration(detail.retained.average)}</dd></div>
              <div><dt>Min</dt><dd>{duration(detail.retained.min)}</dd></div>
              <div><dt>Max</dt><dd>{duration(detail.retained.max)}</dd></div>
            </dl></details>}
          <h3>Check history</h3>
          {detail.checks.length ? <div className="dp-table-wrap"><table className="dp-table dp-monitor-checks"><thead><tr><th>Check</th><th>Result</th><th>Evidence</th></tr></thead><tbody>
            {detail.checks.map((check) => <tr key={check.id}><td>{timestamp(check.startedAt ?? check.intendedAt)}<small>{duration(check.responseMs)}</small></td>
              <td>{check.healthOutcome ? label[check.healthOutcome] : pendingState(check.state) ? check.state === "QUEUED" ? "Queued" : "Running" : "Unknown"}
                {check.message && <small>{check.message}</small>}</td><td>{check.historyId ? <Button variant="quiet" onClick={() => openRun(check.historyId!)}>Open History</Button> :
                canEdit && pendingState(check.state) ? <Button variant="quiet" onClick={() => command("cancel", detail.monitor, check.id)}>Cancel check</Button> : "—"}</td></tr>)}
          </tbody></table></div> : <p className="dp-help-line">No checks in this date range.</p>}
          {(checksPage > 1 || detail.hasMore) && <div className="dp-actions"><Button disabled={checksPage === 1} onClick={() => setChecksPage(checksPage - 1)}>Previous checks</Button>
            <Button disabled={!detail.hasMore} onClick={() => setChecksPage(checksPage + 1)}>Next checks</Button></div>}
        </div>}
      </section>
    </div>
    {(editor === "create" || editor === "edit" && detail) && <MonitorForm key={editor === "edit" ? detail?.monitor.id : "new"}
      workspaceId={workspaceId} projectId={projectId} target={initialTarget} detail={editor === "edit" ? detail : undefined} busy={busy}
      error={error} close={() => { if (!busy) { setForm(undefined); consumeTarget(); setError(""); } }} save={(data) => void write(data)} />}
    {rename && <Dialog title="Rename monitor" close={() => { if (!busy) setRename(undefined); }} locked={busy} restoreFocus>
      <form className="dp-schedule-dialog" onSubmit={(event) => { event.preventDefault(); void write({ action: "rename", id: rename.id, revision: rename.revision, name }); }}>
        <label className="dp-field">Monitor name<input className="studio-control" value={name} required maxLength={100} onChange={(event) => setName(event.target.value)} /></label>
        {error && <Notice tone="error">{error}</Notice>}<Button type="submit" disabled={busy}>Save name</Button></form></Dialog>}
    {confirmation && <Dialog title={confirmation.command === "delete" ? "Delete monitor?" : confirmation.command === "cancel" ? "Cancel check?" : "Allow writes to the target?"}
      description={confirmation.command === "delete" ? "Future checks stop. Retained incidents and execution evidence stay available." : confirmation.command === "cancel"
        ? "The worker will stop the check when it receives the cancellation." : "This request can modify data at the target API."}
      close={() => { if (!busy) setConfirmation(undefined); }} locked={busy} restoreFocus>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="dp-dialog-actions"><Button disabled={busy} onClick={() => setConfirmation(undefined)}>Back</Button>
        <Button variant={confirmation.command === "delete" ? "danger" : "primary"} disabled={busy} onClick={() => void write({ action: confirmation.command,
          id: confirmation.row.id, revision: confirmation.row.revision, confirm: true, runId: confirmation.runId,
          ...(confirmation.command === "check" && { operation: crypto.randomUUID() }),
        })}>Confirm</Button></div></Dialog>}
  </div>;
}

const localDate = (value?: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function MonitorForm({ workspaceId, projectId, target, detail, busy, error, close, save }: {
  workspaceId: string; projectId: string; target?: Target; detail?: MonitorDetail; busy: boolean; error: string;
  close: () => void; save: (data: MonitorMutation) => void;
}) {
  const configuration = detail?.configuration;
  const editing = Boolean(detail);
  const initial = configuration?.standalone as { method?: string; url?: string; headers?: object; auth?: object; body?: unknown; payload?: unknown; cookies?: unknown } | undefined;
  const [catalog, setCatalog] = useState<Catalog>();
  const [attempt, retry] = useState(0);
  const [problem, setProblem] = useState("");
  const [name, setName] = useState(detail?.monitor.name ?? (target ? `${target.name.slice(0, 90)} health` : ""));
  const [mode, setMode] = useState(configuration?.requestId || target ? "saved" : "standalone");
  const [requestId, setRequestId] = useState(configuration?.requestId ?? target?.id ?? "");
  const [environmentId, setEnvironmentId] = useState(configuration?.environmentId ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [method, setMethod] = useState(initial?.method ?? "GET");
  const [requestOptions, setRequestOptions] = useState(JSON.stringify({ headers: initial?.headers, auth: initial?.auth, body: initial?.body,
    payload: initial?.payload, cookies: initial?.cookies }, null, 2));
  const [statuses, setStatuses] = useState(configuration?.checks.statuses.join(", ") ?? "200");
  const [assertions, setAssertions] = useState(JSON.stringify(configuration?.checks.assertions ?? [], null, 2));
  const [interval, setIntervalText] = useState(String(detail?.monitor.intervalMinutes ?? 5));
  const [timeout, setTimeoutText] = useState(String(configuration?.timeoutMs ?? 10_000));
  const [latency, setLatency] = useState(configuration?.latencyMs?.toString() ?? "");
  const [failures, setFailures] = useState(String(configuration?.failureLimit ?? 2));
  const [recoveries, setRecoveries] = useState(String(configuration?.recoveryLimit ?? 2));
  const [start, setStart] = useState(localDate(detail?.monitor.maintenanceFrom));
  const [end, setEnd] = useState(localDate(detail?.monitor.maintenanceTo));
  const [allowWrites, setAllowWrites] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ project: projectId, catalog: "1" });
    teamRequest<Catalog>(`monitors?${params}`, "GET", undefined, controller.signal, workspaceId).then((result) => {
      if (!controller.signal.aborted) { setCatalog(result); if (!editing && result.minimum > 5) setIntervalText(String(result.minimum)); }
    }).catch((cause) => { if (!controller.signal.aborted) setProblem(errorText(cause)); });
    return () => controller.abort();
  }, [projectId, workspaceId, attempt, editing]);

  function submit(event: FormEvent) {
    event.preventDefault(); setProblem("");
    try {
      const advanced = mode === "standalone" ? parseJson(requestOptions) : undefined;
      if (mode === "standalone" && (!advanced || typeof advanced !== "object" || Array.isArray(advanced))) throw new Error("Enter a JSON object for request options.");
      const savedAssertions = parseJson(assertions);
      if (!Array.isArray(savedAssertions)) throw new Error("Enter a JSON array of assertions.");
      save({ action: detail ? "edit" : "create", id: detail?.monitor.id, revision: detail?.monitor.revision, name,
        requestId: mode === "saved" ? requestId : null, standalone: advanced ? { ...advanced, url, method } : undefined,
        environmentId: environmentId || null, intervalMinutes: Number(interval), timeoutMs: Number(timeout), latencyMs: latency ? Number(latency) : null,
        statuses: statuses.split(",").map((value) => /^\s*\d{3}\s*$/.test(value) ? Number(value) : null), assertions: savedAssertions,
        failureLimit: Number(failures), recoveryLimit: Number(recoveries), allowWrites, maintenanceFrom: start ? new Date(start).toISOString() : null,
        maintenanceTo: end ? new Date(end).toISOString() : null });
    } catch (cause) { setProblem(errorText(cause)); }
  }
  return <Dialog title={detail ? "Edit monitor" : "Create monitor"} close={close} locked={busy} restoreFocus>
    <form className="dp-schedule-dialog" onSubmit={submit}>
      {!catalog && !problem && <LoadingState>Loading monitor targets…</LoadingState>}
      <fieldset disabled={busy} className="dp-schedule-dialog">
        <label className="dp-field">Monitor name<input data-initial-focus className="studio-control" required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <div className="dp-config-grid">
          <label className="dp-field">Target type<select aria-label="Monitor target type" className="studio-control" value={mode} onChange={(event) => setMode(event.target.value)}>
            <option value="standalone">Standalone HTTP check</option><option value="saved">Saved request</option></select></label>
          <label className="dp-field">Environment<select aria-label="Monitor environment" className="studio-control" value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
            <option value="">No environment</option>{catalog?.environments.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select></label>
          {mode === "saved" ? <label className="dp-field">Saved request<select aria-label="Saved monitoring request" className="studio-control" required value={requestId} onChange={(event) => setRequestId(event.target.value)}>
            <option value="">Choose a saved request</option>{catalog?.requests.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select></label> : <>
            <label className="dp-field">HTTP method<select aria-label="Monitor HTTP method" className="studio-control" value={method} onChange={(event) => setMethod(event.target.value)}>
              {HTTP_METHODS.map((method) => <option key={method}>{method}</option>)}</select></label>
            <label className="dp-field">Target URL<input className="studio-control" value={url} required placeholder="https://api.example.test/health" onChange={(event) => setUrl(event.target.value)} /></label>
          </>}
          <label className="dp-field">Interval (minutes)<input className="studio-control" type="number" min={catalog?.minimum ?? 5} max={43200} required value={interval} onChange={(event) => setIntervalText(event.target.value)} /></label>
          <label className="dp-field">Timeout (ms)<input className="studio-control" type="number" min={250} max={60000} required value={timeout} onChange={(event) => setTimeoutText(event.target.value)} /></label>
          <label className="dp-field">Expected HTTP statuses<input className="studio-control" required value={statuses} onChange={(event) => setStatuses(event.target.value)} /></label>
          <label className="dp-field">Latency threshold (ms)<input className="studio-control" type="number" min={1} max={Number(timeout) || 60000} value={latency} onChange={(event) => setLatency(event.target.value)} /></label>
          <label className="dp-field">Consecutive failures<input className="studio-control" type="number" min={1} max={10} required value={failures} onChange={(event) => setFailures(event.target.value)} /></label>
          <label className="dp-field">Consecutive recoveries<input className="studio-control" type="number" min={1} max={10} required value={recoveries} onChange={(event) => setRecoveries(event.target.value)} /></label>
        </div>
        <details><summary>Assertions</summary><JsonEditor label="Response assertion definitions" compact value={assertions} onChange={setAssertions} /></details>
        {mode === "standalone" && <details><summary>Headers, authentication and body</summary><p className="dp-help-line">Use request options in JSON and environment references for credentials.</p>
          <JsonEditor label="Monitor request options" compact value={requestOptions} onChange={setRequestOptions} /></details>}
        <details open={Boolean(detail?.monitor.maintenanceFrom)}><summary>Maintenance window</summary><div className="dp-config-grid">
          <label className="dp-field">Starts (local time)<input className="studio-control" type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} /></label>
          <label className="dp-field">Ends (local time)<input className="studio-control" type="datetime-local" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
        </div></details>
        {catalog?.owner && <label className="dp-check"><input type="checkbox" checked={allowWrites} onChange={(event) => setAllowWrites(event.target.checked)} />Authorize recurring checks if this request can modify data.</label>}
      </fieldset>
      {(problem || error) && <Notice tone="error" action={!catalog && <Button onClick={() => { setProblem(""); retry((value) => value + 1); }}>Retry loading targets</Button>}>{problem || error}</Notice>}
      <div className="dp-dialog-actions"><Button type="submit" variant="primary" disabled={busy || !catalog}>{busy ? "Saving…" : detail ? "Save monitor" : "Create monitor"}</Button></div>
    </form>
  </Dialog>;
}
