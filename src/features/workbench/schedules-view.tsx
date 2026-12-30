/** Purpose: Presents persistent schedule management, upcoming runs and retained results in Workbench. */

import { useEffect, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import { CalendarClock, Plus } from "lucide-react";
import { Button, LoadingState, Notice, StatusBadge } from "@/features/playground/workspace-controls";
import { scheduleKinds, scheduleLabels, type ScheduleItem, type ScheduleKind, type ScheduleOccurrence, type ScheduleTarget } from "@/features/workspace/schedule-data";
import { teamRequest } from "@/features/workspace/team-client";
import { ActionMenu, type MenuAction } from "./action-menu";
import { Blank, Dialog, SearchField } from "./controls";
const ScheduleDurationChart = dynamic(() => import("./analytics-charts").then(({ ScheduleDurationChart }) => ScheduleDurationChart), { ssr: false });

type Option = { id: string; name: string };
type Catalog = Record<ScheduleKind | "environments" | "agents", Option[]> & { owner: boolean };
type Listing = { items: ScheduleItem[]; page: number; count: number; pageSize: number; workerReady: boolean;
  metrics: { active: number; paused: number; running: number; failed: number } };
type Detail = { schedule: ScheduleItem; runs: ScheduleOccurrence[]; upcoming: string[]; passRate: number | null; consecutiveFailures: number };
type Command = "pause" | "resume" | "duplicate" | "delete" | "run" | "cancel";
const working = (state: string) => state === "QUEUED" || state === "RUNNING";
const labels: Record<string, string> = { QUEUED: "Queued", RUNNING: "Running", PASSED: "Passed", FAILED: "Failed", ERROR: "Error", SKIPPED: "Skipped", CANCELLED: "Cancelled" };
const message = (error: unknown) => error instanceof Error ? error.message : "Schedules are unavailable.";
const frequency = (row: ScheduleItem) => row.cadence === "cron" ? row.cron : row.intervalMinutes! % 1440 === 0
  ? `Every ${row.intervalMinutes! / 1440} d` : row.intervalMinutes! % 60 === 0 ? `Every ${row.intervalMinutes! / 60} h` : `Every ${row.intervalMinutes} min`;
const time = (value: string | null, zone?: string) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(new Date(value)) : "—";

function RunBadge({ state }: { state?: string }) {
  return state ? <StatusBadge tone={state === "PASSED" ? "positive" : state === "FAILED" || state === "ERROR" ? "negative" : state === "RUNNING" ? "warning" : undefined}>
    {labels[state] ?? state}</StatusBadge> : <span className="text-muted">—</span>;
}

export function SchedulesView({ workspaceId, projectId, canEdit, owner, initialTarget, consumeTarget, openRun, selectedId, configureAlert }: {
  selectedId?: string; configureAlert?: (target: { id: string; name: string; projectId: string }) => void;
  workspaceId: string; projectId: string; canEdit: boolean; owner: boolean; initialTarget?: ScheduleTarget; consumeTarget: () => void; openRun: (id: string) => void;
}) {
  const [listing, setListing] = useState<Listing>();
  const [detail, setDetail] = useState<Detail>();
  const [selected, setSelected] = useState(selectedId ?? "");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [form, setForm] = useState<"new" | ScheduleItem>();
  const [confirmation, setConfirmation] = useState<{ row: ScheduleItem; action: Command; runId?: string }>();
  const [rename, setRename] = useState<ScheduleItem>();
  const [name, setName] = useState("");
  const active = detail?.schedule.id === selected ? detail : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ project: projectId, q: search, status, kind, page: String(page) });
    const timer = setTimeout(() => {
      teamRequest<Listing>(`schedules?${query}`, "GET", undefined, controller.signal, workspaceId).then((value) => {
        if (!controller.signal.aborted) { setListing(value); setListError(""); }
      }).catch((error) => { if (!controller.signal.aborted) setListError(message(error)); });
    }, search ? 180 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [workspaceId, projectId, search, status, kind, page, refresh]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ project: projectId, id: selected });
    teamRequest<Detail>(`schedules?${query}`, "GET", undefined, controller.signal, workspaceId).then((value) => {
      if (!controller.signal.aborted) { setDetail(value); setDetailError(""); }
    }).catch((error) => { if (!controller.signal.aborted) setDetailError(message(error)); });
    return () => controller.abort();
  }, [workspaceId, projectId, selected, refresh]);
  const hasWork = Boolean(listing?.metrics.running || active?.runs.some(({ state }) => working(state)));
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden && !pending) setRefresh((value) => value + 1); }, hasWork ? 2800 : 15_000);
    return () => clearInterval(timer);
  }, [hasWork, pending]);

  function select(id: string) {
    setSelected(id); setDetailError(""); setError("");
    if (matchMedia("(max-width: 1050px)").matches) requestAnimationFrame(() => document.getElementById("dp-schedule-details")?.scrollIntoView({ block: "nearest" }));
  }
  async function write(data: object) {
    if (pending) return;
    setPending(true); setError("");
    try {
      const result = await teamRequest<{ schedule?: ScheduleItem; deleted?: boolean; run?: ScheduleOccurrence }>("schedules", "POST", { projectId, ...data }, undefined, workspaceId);
      if (result.schedule) select(result.schedule.id);
      if (result.deleted && confirmation?.row.id === selected) setSelected("");
      setForm(undefined); consumeTarget(); setRename(undefined); setConfirmation(undefined); setRefresh((value) => value + 1);
    } catch (error) { setError(message(error)); }
    finally { setPending(false); }
  }
  function command(action: Command, row: ScheduleItem, runId?: string) {
    setError("");
    if (action === "delete" || action === "cancel" || row.allowWrites && (action === "run" || action === "resume")) { setConfirmation({ row, action, runId }); return; }
    void write({ action, id: row.id, revision: row.revision, ...(action === "run" && { operation: crypto.randomUUID() }) });
  }
  function menu(row: ScheduleItem): MenuAction[] {
    const disabled = pending || row.allowWrites && !owner;
    return [{ label: "Edit schedule", disabled, run: () => { setError(""); setForm(row); } },
      ...(owner && configureAlert ? [{ label: "Configure alerts", run: () => configureAlert({ id: row.id, name: row.name, projectId }) }] : []),
      { label: "Rename schedule", disabled, run: () => { setError(""); setName(row.name); setRename(row); } },
      { label: "Run now", disabled: disabled || !listing?.workerReady, run: () => command("run", row) },
      { label: row.paused ? "Resume" : "Pause", disabled: row.paused ? disabled : pending, run: () => command(row.paused ? "resume" : "pause", row) },
      { label: "Duplicate", disabled, run: () => command("duplicate", row) },
      { label: "Delete schedule", disabled, danger: true, separator: true, run: () => command("delete", row) }];
  }
  const editor = form || (initialTarget && "new");
  const locked = pending || active?.schedule.allowWrites && !owner;
  return <div className="dp-page dp-schedules-page">
    <header className="dp-page-heading"><div className="dp-page-title"><span className="dp-page-icon"><CalendarClock size={19} /></span>
      <div><h1>Schedules</h1><p>Run saved project tests in the background.</p></div></div>
      {canEdit && <Button variant="primary" onClick={() => { setError(""); setForm("new"); }}><Plus size={14} />Create schedule</Button>}</header>
    {listing && <div className="dp-schedule-metrics" aria-label="Schedule metrics">
      <span>Active <strong>{listing.metrics.active}</strong></span><span>Paused <strong>{listing.metrics.paused}</strong></span>
      <span>Queued or running <strong>{listing.metrics.running}</strong></span><span>Failed in 24 hours <strong>{listing.metrics.failed}</strong></span></div>}
    {listing && !listing.workerReady && <Notice>No worker is ready. Schedules can be saved and will run when hosted execution is available.</Notice>}
    {!editor && !confirmation && !rename && error && <Notice tone="error">{error}</Notice>}
    <div className="dp-schedule-grid">
      <section className="dp-workpane" aria-label="Project schedules">
        <div className="dp-pane-toolbar dp-schedule-filters">
          <SearchField label="Find schedules" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
          <select className="studio-control" aria-label="Schedule status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">All statuses</option><option value="active">Active</option><option value="paused">Paused</option><option value="ended">Ended</option></select>
          <select className="studio-control" aria-label="Target type" value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }}>
            <option value="">All targets</option>{scheduleKinds.map((key) => <option key={key} value={key}>{scheduleLabels[key]}</option>)}</select>
          <Button onClick={() => setRefresh((value) => value + 1)}>Refresh</Button>
        </div>
        {listError && <Notice tone="error" action={<Button onClick={() => setRefresh((value) => value + 1)}>Retry</Button>}>{listError}</Notice>}
        {!listing && !listError && <div className="dp-pane-body"><LoadingState>Loading schedules…</LoadingState></div>}
        {listing && (listing.items.length ? <div className="dp-table-wrap"><table className="dp-table dp-schedule-table"><thead><tr>
          <th>Schedule</th><th className="dp-schedule-wide">Environment</th><th className="dp-schedule-wide">Frequency</th><th>Next run</th><th>Last result</th><th><span className="sr-only">Actions</span></th>
        </tr></thead><tbody>{listing.items.map((row) => <tr key={row.id} data-selected={selected === row.id} onClick={() => select(row.id)}>
          <td><button className="dp-text-button" type="button" aria-pressed={selected === row.id} onClick={(event) => { event.stopPropagation(); select(row.id); }}>{row.name}</button>
            <small>{scheduleLabels[row.targetKind]} · {row.targetName}</small><small>{row.paused ? "Paused" : row.nextRunAt ? "Active" : "Ended"}</small></td>
          <td className="dp-schedule-wide">{row.environmentName || "None"}</td><td className="dp-schedule-wide" title={frequency(row) ?? undefined}>{frequency(row)}</td>
          <td>{time(row.nextRunAt, row.timezone)}</td><td><RunBadge state={row.last?.state} /></td>
          <td onClick={(event) => event.stopPropagation()}>{canEdit && <ActionMenu label={`Actions for ${row.name}`} actions={menu(row)} />}</td>
        </tr>)}</tbody></table></div> : <Blank icon={<CalendarClock size={18} />} title={search || status || kind ? "No matching schedules" : "No schedules yet"}>
          {search || status || kind ? "Change the search or filters to find a schedule." : canEdit ? "Create a schedule for a saved request, suite, workflow or baseline." : "A workspace editor can create schedules."}</Blank>)}
        {listing && listing.count > listing.pageSize && <div className="dp-pane-toolbar dp-pane-footer"><Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous page</Button>
          <span>Page {listing.page}</span><Button disabled={listing.page * listing.pageSize >= listing.count} onClick={() => setPage(page + 1)}>Next page</Button></div>}
      </section>
      <section className="dp-workpane" aria-label="Schedule details" id="dp-schedule-details">
        <div className="dp-pane-heading"><div><h2>{active?.schedule.name ?? "Schedule details"}</h2>
          {active && <p>{active.schedule.paused ? "Paused" : active.schedule.nextRunAt ? "Active" : "Ended"} · {active.schedule.timezone}</p>}</div></div>
        {!selected && <Blank icon={<CalendarClock size={18} />} title="Select a schedule">Open a row to see its configuration and execution history.</Blank>}
        {selected && !active && !detailError && <div className="dp-pane-body"><LoadingState>Loading schedule…</LoadingState></div>}
        {detailError && <Notice tone="error" action={<Button onClick={() => setRefresh((value) => value + 1)}>Retry</Button>}>{detailError}</Notice>}
        {active && <div className="dp-pane-body dp-schedule-detail">
          {canEdit && <div className="dp-actions">
            <Button variant="primary" disabled={locked || !listing?.workerReady || active.runs.some(({ state }) => working(state))} onClick={() => command("run", active.schedule)}>Run now</Button>
            <Button disabled={pending || active.schedule.paused && locked} onClick={() => command(active.schedule.paused ? "resume" : "pause", active.schedule)}>{active.schedule.paused ? "Resume" : "Pause"}</Button>
            <ActionMenu label="Schedule options" actions={menu(active.schedule)} />
          </div>}
          <dl className="dp-metadata">
            <div><dt>Target</dt><dd>{active.schedule.targetName}</dd></div><div><dt>Environment</dt><dd>{active.schedule.environmentName || "None"}</dd></div>
            <div><dt>Frequency</dt><dd>{frequency(active.schedule)}</dd></div><div><dt>Next run</dt><dd>{time(active.schedule.nextRunAt, active.schedule.timezone)}</dd></div>
            <div><dt>Missed runs</dt><dd>{active.schedule.missedPolicy === "latest" ? "Run the latest missed occurrence" : "Skip outdated occurrences"}</dd></div>
            <div><dt>Execution</dt><dd>{active.schedule.localDeviceId ? "Local Agent" : "Cloud"}</dd></div>
            <div><dt>Overlap / retries</dt><dd>Skip overlapping runs · {active.schedule.retries} retries</dd></div>
            <div><dt>Success rate</dt><dd>{active.passRate === null ? "—" : `${active.passRate.toFixed(1)}%`}</dd></div>
            <div><dt>Consecutive failures</dt><dd>{active.consecutiveFailures}</dd></div>
          </dl>
          {active.upcoming.length > 0 && <details><summary>Upcoming executions</summary><ul>{active.upcoming.map((date) => <li key={date}>{time(date, active.schedule.timezone)}</li>)}</ul></details>}
          <h3>Recent executions</h3>
          {active.runs.length ? <><ScheduleDurationChart rows={active.runs} />
            <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Intended time</th><th>Result</th><th>Actions</th></tr></thead><tbody>
              {active.runs.map((run) => <tr key={run.id}><td>{time(run.intendedAt, active.schedule.timezone)}<small>{run.trigger === "manual" ? "Run now" : run.attempt ? `Retry ${run.attempt}` : "Scheduled"}</small></td>
                <td><RunBadge state={run.state} />{run.message && <small>{run.message}</small>}</td><td>{run.historyId ? <Button variant="quiet" onClick={() => openRun(run.historyId!)}>Open History</Button>
                  : canEdit && working(run.state) ? <Button variant="quiet" disabled={pending} onClick={() => command("cancel", active.schedule, run.id)}>Cancel run</Button> : "—"}</td></tr>)}
            </tbody></table></div></> : <p className="dp-help-line">No executions have been recorded.</p>}
        </div>}
      </section>
    </div>
    {editor && <ScheduleForm workspaceId={workspaceId} projectId={projectId} target={initialTarget} row={editor === "new" ? undefined : editor}
      pending={pending} error={error} close={() => { if (!pending) { setForm(undefined); consumeTarget(); setError(""); } }} save={(values) => void write(values)} />}
    {rename && <Dialog title="Rename schedule" close={() => { if (!pending) setRename(undefined); }} locked={pending} restoreFocus>
      <form className="dp-schedule-dialog" onSubmit={(event) => { event.preventDefault(); void write({ action: "rename", id: rename.id, revision: rename.revision, name }); }}>
        <label className="dp-field">Schedule name<input className="studio-control" value={name} required maxLength={100} onChange={(event) => setName(event.target.value)} /></label>
        {error && <Notice tone="error">{error}</Notice>}<Button type="submit" disabled={pending}>Save name</Button></form></Dialog>}
    {confirmation && <Dialog title={confirmation.action === "delete" ? "Delete schedule?" : confirmation.action === "cancel" ? "Cancel this execution?" : "Allow writes to the target?"}
      description={confirmation.action === "delete" ? "Queued and running executions will be stopped. Retained results stay in History." :
        confirmation.action === "cancel" ? "Studio stops remaining work when cancellation reaches the worker." : "This request may modify target data."}
      close={() => { if (!pending) setConfirmation(undefined); }} locked={pending} restoreFocus>
      {error && <Notice tone="error">{error}</Notice>}<div className="dp-dialog-actions"><Button disabled={pending} onClick={() => setConfirmation(undefined)}>Back</Button>
        <Button variant={confirmation.action === "delete" ? "danger" : "primary"} disabled={pending} onClick={() => void write({
          action: confirmation.action, id: confirmation.row.id, revision: confirmation.row.revision, runId: confirmation.runId, confirm: true,
          ...(confirmation.action === "run" && { operation: crypto.randomUUID() }),
        })}>Confirm</Button></div></Dialog>}
  </div>;
}

function ScheduleForm({ workspaceId, projectId, target, row, pending, error, close, save }: {
  workspaceId: string; projectId: string; target?: ScheduleTarget; row?: ScheduleItem; pending: boolean; error: string; close: () => void; save: (values: object) => void;
}) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [problem, setProblem] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [name, setName] = useState(row?.name ?? (target?.name ? `${target.name.slice(0, 90)} schedule` : ""));
  const [kind, setKind] = useState<ScheduleKind>(row?.targetKind ?? target?.kind ?? "requests");
  const [targetId, setTargetId] = useState(row?.targetId ?? target?.id ?? "");
  const [environmentId, setEnvironment] = useState(row?.environmentId ?? "");
  const [device, setDevice] = useState(row?.localDeviceId ?? "");
  const [cadence, setCadence] = useState(row?.cadence ?? "interval");
  const [interval, setIntervalText] = useState(String(row?.intervalMinutes ?? 60));
  const [unit, setUnit] = useState("1");
  const [cron, setCron] = useState(row?.cron ?? "0 9 * * 1-5");
  const [timezone, setTimezone] = useState(row?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
  const [starts, setStarts] = useState(row?.startsAt?.slice(0, 10) ?? "");
  const [ends, setEnds] = useState(row?.endsAt?.slice(0, 10) ?? "");
  const [policy, setPolicy] = useState(row?.missedPolicy ?? "skip");
  const [retries, setRetries] = useState(String(row?.retries ?? 0));
  const [allowWrites, setAllowWrites] = useState(false);
  const [upcoming, setUpcoming] = useState<string[]>();
  const [previewing, setPreviewing] = useState(false);
  const fields = { cadence, intervalMinutes: Number(interval) * Number(unit), cron, timezone, missedPolicy: policy,
    startsAt: starts ? starts + "T00:00:00.000Z" : null, endsAt: ends ? ends + "T23:59:59.999Z" : null };
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<Catalog>(`schedules?${new URLSearchParams({ project: projectId, catalog: "1" })}`, "GET", undefined, controller.signal, workspaceId)
      .then((value) => { if (!controller.signal.aborted) setCatalog(value); })
      .catch((error) => { if (!controller.signal.aborted) setProblem(message(error)); });
    return () => controller.abort();
  }, [workspaceId, projectId, refresh]);

  async function preview() {
    setPreviewing(true); setProblem(""); setUpcoming(undefined);
    try { setUpcoming((await teamRequest<{ upcoming: string[] }>("schedules", "POST", { projectId, action: "preview", ...fields }, undefined, workspaceId)).upcoming); }
    catch (error) { setProblem(message(error)); }
    finally { setPreviewing(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    save({ action: row ? "edit" : "create", id: row?.id, revision: row?.revision, name, targetId, targetKind: kind,
      environmentId: environmentId || null, localDeviceId: device || null, allowWrites, retries: Number(retries), ...fields });
  }
  return <Dialog title={row ? "Edit schedule" : "Create schedule"} close={close} locked={pending} restoreFocus>
    <form className="dp-schedule-dialog" onSubmit={submit} onChange={() => setUpcoming(undefined)}>
      {!catalog && !problem && <LoadingState>Loading saved targets…</LoadingState>}
      <label className="dp-field">Schedule name<input data-initial-focus className="studio-control" required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="dp-config-grid">
        <label className="dp-field">Target type<select aria-label="Schedule target type" className="studio-control" value={kind} onChange={(event) => { setKind(event.target.value as ScheduleKind); setTargetId(""); }}>
          {scheduleKinds.map((value) => <option key={value} value={value}>{scheduleLabels[value]}</option>)}</select></label>
        <label className="dp-field">Saved target<select aria-label="Saved target" className="studio-control" required value={targetId} onChange={(event) => setTargetId(event.target.value)}>
          <option value="">Choose a target</option>{targetId && !catalog?.[kind].some(({ id }) => id === targetId) && <option value={targetId}>{row?.targetName ?? target?.name ?? "Selected target"}</option>}
          {catalog?.[kind].map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="dp-field">Execution<select aria-label="Schedule execution" className="studio-control" value={device}
          onChange={(event) => { setDevice(event.target.value); if (event.target.value) setRetries("0"); }}>
          <option value="">Cloud</option>
          {device && !catalog?.agents?.some(({ id }) => id === device) && <option value={device}>Unavailable Local Agent</option>}
          {catalog?.agents?.map(({ id, name }) => <option value={id} key={id}>Local · {name}</option>)}
        </select></label>
        <label className="dp-field">Environment<select aria-label="Schedule environment" className="studio-control" value={environmentId} onChange={(event) => setEnvironment(event.target.value)}>
          <option value="">No environment</option>{environmentId && !catalog?.environments.some(({ id }) => id === environmentId) && <option value={environmentId}>{row?.environmentName ?? "Selected environment"}</option>}
          {catalog?.environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="dp-field">Frequency<select aria-label="Schedule frequency" className="studio-control" value={cadence} onChange={(event) => setCadence(event.target.value as "interval" | "cron")}>
          <option value="interval">Fixed interval</option><option value="cron">Custom cron</option></select></label>
        {cadence === "interval" ? <label className="dp-field">Every<span className="dp-actions"><input aria-label="Interval length" className="studio-control" type="number" min="1" required value={interval} onChange={(event) => setIntervalText(event.target.value)} />
          <select aria-label="Interval unit" className="studio-control" value={unit} onChange={(event) => setUnit(event.target.value)}><option value="1">Minutes</option><option value="60">Hours</option><option value="1440">Days</option></select></span></label>
          : <label className="dp-field">Cron expression<input className="studio-control" required value={cron} maxLength={120} onChange={(event) => setCron(event.target.value)} /><small>Minute, hour, day, month, weekday.</small></label>}
        <label className="dp-field">Timezone<input className="studio-control" required list="dp-schedule-zones" value={timezone} onChange={(event) => setTimezone(event.target.value)} />
          <datalist id="dp-schedule-zones"><option value="UTC" />{Intl.supportedValuesOf("timeZone").map((zone) => <option key={zone} value={zone} />)}</datalist></label>
        <label className="dp-field">Starts (UTC)<input className="studio-control" type="date" value={starts} onChange={(event) => setStarts(event.target.value)} /></label>
        <label className="dp-field">Ends (UTC)<input className="studio-control" type="date" value={ends} onChange={(event) => setEnds(event.target.value)} /></label>
        <label className="dp-field">Missed runs<select aria-label="Missed runs" className="studio-control" value={policy} onChange={(event) => setPolicy(event.target.value as "skip" | "latest")}>
          <option value="skip">Skip outdated occurrences</option><option value="latest">Run only the latest missed occurrence</option></select></label>
        <label className="dp-field">Retries<select aria-label="Schedule retries" className="studio-control" disabled={!!device} value={retries} onChange={(event) => setRetries(event.target.value)}>
          {[0, 1, 2].map((value) => <option key={value}>{value}</option>)}</select></label>
      </div>
      <p className="dp-help-line">Overlapping runs are skipped. Retries are limited to read-only targets.</p>
      {catalog?.owner && <label className="dp-check"><input type="checkbox" checked={allowWrites} onChange={(event) => setAllowWrites(event.target.checked)} />Authorize recurring execution if this target can modify data.</label>}
      {(error || problem) && <Notice tone="error" action={!catalog && <Button onClick={() => { setProblem(""); setRefresh((value) => value + 1); }}>Retry loading targets</Button>}>{error || problem}</Notice>}
      {upcoming && <p role="status">{upcoming.length ? upcoming.map((value) => time(value, timezone)).join(" · ") : "No execution falls in this date range."}</p>}
      <div className="dp-dialog-actions"><Button disabled={pending || previewing} onClick={() => void preview()}>{previewing ? "Checking…" : "Preview next runs"}</Button>
        <Button variant="primary" type="submit" disabled={pending || !catalog}>{pending ? "Saving…" : row ? "Save schedule" : "Create schedule"}</Button></div>
    </form>
  </Dialog>;
}
