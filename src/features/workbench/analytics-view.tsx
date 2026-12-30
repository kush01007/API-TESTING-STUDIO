/** Purpose: Displays server-aggregated project trends and accessible execution metric tables. */

import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import dynamic from "next/dynamic";
import { ChartColumnIncreasing, RefreshCw } from "lucide-react";
import { Button, LoadingState, Notice, Tabs } from "@/features/playground/workspace-controls";
import { CoverageView } from "./coverage-view";
import { historySources, type AnalyticsData, type HistoryOutcome } from "@/features/workspace/history-data";
import { calendarBoundary, calendarRange } from "@/features/workspace/history-dates";
import { analyticsHistoryFilters, type HistoryFilterState } from "@/features/workspace/history-navigation";
import { canRetainWorkspaceData, teamRequest } from "@/features/workspace/team-client";
import { Blank } from "./controls";
import { ReportExport } from "./report-export";

const AnalyticsCharts = dynamic(() => import("./analytics-charts"), { ssr: false, loading: () => <LoadingState>Loading charts…</LoadingState> });

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const rate = (value: number | null) => value === null ? "—" : number.format(value * 100) + "%";
const duration = (value: number | null) => value === null ? "—" : number.format(value) + " ms";
const calendarDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const readableDay = (day: string) => calendarDate.format(new Date(day + "T12:00:00Z"));
const ranges = [["1", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["custom", "Custom range"]] as const;
type Range = (typeof ranges)[number][0];

function ratio(value: number, max: number): CSSProperties {
  return { "--dp-ratio": (max ? value / max * 100 : 0) + "%" } as CSSProperties;
}

function Distribution({ title, rows }: { title: string; rows: { label: string; count: number; tone?: string }[] }) {
  const maximum = Math.max(0, ...rows.map(({ count }) => count));
  return <section className="dp-workpane dp-analytics-panel"><div className="dp-pane-heading"><h2>{title}</h2></div>
    <div className="dp-pane-body">
      {!maximum ? <p className="dp-help-line">No observations in this range.</p> : <table className="dp-analytics-distribution">
        <tbody>{rows.map(({ label, count, tone }) => <tr key={label}><th scope="row">{label}</th>
          <td aria-hidden="true"><span className="dp-analytics-bar" data-tone={tone} style={ratio(count, maximum)} /></td>
          <td>{number.format(count)}</td></tr>)}</tbody>
      </table>}
    </div>
  </section>;
}

function Ranked({ slow, rows }: { slow?: boolean; rows: AnalyticsData["slowest"] | AnalyticsData["failing"] }) {
  return <section className="dp-workpane dp-analytics-panel">
    <div className="dp-pane-heading"><div><h2>{slow ? "Slowest repeat endpoints" : "Frequently failing requests and suites"}</h2>
      <p>{slow ? "Ranked by mean response time with at least two captures per endpoint." : "Ranked by failed executions in the selected range."}</p></div></div>
    {rows.length ? <div className="dp-table-wrap" tabIndex={0}><table className="dp-table">
      <thead><tr><th>{slow ? "Endpoint" : "Execution"}</th><th>Samples</th><th>{slow ? "Avg. response" : "Failed"}</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.label}><td>{row.label}</td><td>{row.count}</td>
        <td>{"duration" in row ? duration(row.duration) : row.failed}</td></tr>)}</tbody>
    </table></div> : <div className="dp-pane-body"><p className="dp-help-line">Insufficient matching executions in this range.</p></div>}
  </section>;
}

export function AnalyticsView({ workspaceId, projectId, projects, chooseProject, openHistory, actions, notify, active }: {
  actions: React.ComponentProps<typeof CoverageView>["actions"];
  notify: React.ComponentProps<typeof CoverageView>["notify"];
  active: boolean;
  workspaceId: string; projectId: string; projects: { id: string; name: string }[]; chooseProject: (id: string) => void;
  openHistory: (filters: HistoryFilterState) => void;
}) {
  const [tab, setTab] = useState<"executions" | "coverage">("executions");
  const [mode, setMode] = useState<Range>("7");
  const [draft, setDraft] = useState(() => calendarRange(7));
  const [range, setRange] = useState(draft);
  const [source, setSource] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [validation, setValidation] = useState("");
  const [response, setResponse] = useState<{ key: string; scope: string; metrics?: AnalyticsData; error?: string }>();
  const query = new URLSearchParams({ project: projectId, from: calendarBoundary(range.start), to: calendarBoundary(range.end, true),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC", ...(source && { source }) }).toString();
  const scope = workspaceId + "|" + query;
  const key = scope + "|" + refresh;
  const shown = response?.key === key ? response : undefined;
  // Preserve the same scope's charts while refreshing; never show another
  // project's or date range's data under the current filters.
  const metrics = response?.scope === scope ? response.metrics : undefined;
  const pending = !shown;

  useEffect(() => {
    if (tab !== "executions" || !active) return;
    const controller = new AbortController();
    teamRequest<AnalyticsData>("analytics?" + query, "GET", undefined, controller.signal, workspaceId)
      .then((metrics) => { if (!controller.signal.aborted) setResponse({ key, scope, metrics }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResponse((previous) => ({ key, scope,
          metrics: canRetainWorkspaceData(error) && previous?.scope === scope ? previous.metrics : undefined,
          error: error instanceof Error ? error.message : "Could not load analytics." }));
      });
    return () => controller.abort();
  }, [key, query, scope, workspaceId, tab, active]);

  function apply(event: FormEvent) {
    event.preventDefault();
    try {
      const from = calendarBoundary(draft.start);
      const to = calendarBoundary(draft.end, true);
      if (from >= to) throw new Error("The end date must be on or after the start date.");
      const days = (Date.parse(draft.end + "T00:00:00Z") - Date.parse(draft.start + "T00:00:00Z")) / 86400000 + 1;
      if (days > 366) throw new Error("Choose a range of up to 366 calendar days.");
      setValidation(""); setRange(draft);
    } catch (error) { setValidation(error instanceof Error ? error.message : "Choose a valid date range."); }
  }

  function drillDown(outcome?: HistoryOutcome, day?: string) {
    openHistory({ ...analyticsHistoryFilters(projectId, range, outcome, day), source });
  }

  return <div className="dp-workpage dp-history-page dp-analytics-page">
    <Tabs label="Analytics" group="dp-analytics" value={tab} items={[["executions", "Executions"], ["coverage", "Coverage"]]} onChange={setTab} />
    <div role="tabpanel" aria-labelledby={"dp-analytics-tab-" + tab} id={"dp-analytics-panel-" + tab} className="dp-analytics-content">
    <div className="dp-analytics-toolbar"><header className="dp-page-heading"><div className="dp-page-title"><span className="dp-page-icon"><ChartColumnIncreasing size={20} /></span><div>
      <h1>{tab === "coverage" ? "API Coverage" : "Execution Analytics"}</h1><p>{readableDay(range.start)}{range.start !== range.end && <> – {readableDay(range.end)}</>}</p>
    </div></div></header>
    <form className="dp-history-filters" aria-label="Analytics date range" onSubmit={apply}>
      <label className="dp-field">Project<select className="studio-control" value={projectId} onChange={(event) => chooseProject(event.target.value)}>
        {projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label className="dp-field">Source<select aria-label="Analytics execution source" className="studio-control" value={source} onChange={(event) => setSource(event.target.value)}>
        <option value="">All sources</option>{Object.entries(historySources).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="dp-field">Date range<select className="studio-control" value={mode} onChange={(event) => {
        const selected = event.target.value as Range;
        setMode(selected); setValidation("");
        if (selected !== "custom") { const next = calendarRange(Number(selected)); setDraft(next); setRange(next); }
      }}>{ranges.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {mode === "custom" && <>
        <label className="dp-field">From<input className="studio-control" type="date" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} /></label>
        <label className="dp-field">Through<input className="studio-control" type="date" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} /></label>
        <Button variant="primary" type="submit">Apply range</Button>
      </>}
      <Button className="dp-analytics-refresh" title="Refresh analytics" aria-label="Refresh analytics" disabled={tab === "executions" && pending} onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={16} aria-hidden="true" /></Button>
      {tab === "executions" && <ReportExport workspaceId={workspaceId} label="Export Analytics" scopes={projectId ? [{
        scope: { mode: "analytics", query }, description: `${projects.find(({ id }) => id === projectId)?.name ?? "Selected project"} · ${readableDay(range.start)} through ${readableDay(range.end)} · ${Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC"}`,
      }] : []} reason="Select a project to export its Analytics." />}
    </form></div>
    {validation && <Notice tone="error">{validation}</Notice>}
    {tab === "coverage" ? active && <CoverageView key={projectId} workspaceId={workspaceId} projectId={projectId}
      query={query} start={range.start} end={range.end} actions={actions} notify={notify} refresh={refresh} /> : <>
    {pending && !metrics && <LoadingState>Loading analytics…</LoadingState>}
    {pending && metrics && <p className="dp-analytics-update" role="status">Refreshing analytics… Showing last loaded values.</p>}
    {shown?.error && <><Notice tone="error">{shown.error}{metrics && " Showing last loaded values."}</Notice><Button onClick={() => setRefresh((value) => value + 1)}>Retry analytics</Button></>}
    {metrics && (metrics.total ? <>
      <dl className="dp-analytics-metrics" aria-label="Execution summary">
        {[
          ["Total executions", metrics.total], ["Success rate", rate(metrics.successRate)],
          ["Average response time", duration(metrics.average)], ["Regressions", metrics.regressions],
        ].map(([label, value]) => <div key={label}><dt title={label === "Success rate" ? "Passed ÷ (passed + failed + errors). Cancelled and skipped executions are excluded." : undefined}>{label}{label === "Success rate" && <span className="dp-sr-only">: passed divided by passed plus failed plus errors; cancelled and skipped excluded.</span>}</dt><dd>{typeof value === "number" ? number.format(value) : value}</dd></div>)}
      </dl>
      <div className="dp-analytics-secondary" aria-label="Additional execution metrics">
        <section><h2>Outcomes</h2><p><span><i data-outcome="passed" /> <b>{number.format(metrics.passed)}</b> passed</span><span><i data-outcome="failed" /> <b>{number.format(metrics.failed)}</b> failed</span><span><i data-outcome="errors" /> <b>{number.format(metrics.errors)}</b> errors</span><span><b>{number.format(metrics.cancelled)}</b> cancelled</span><span><b>{number.format(metrics.skipped)}</b> skipped</span></p></section>
        <section><h2>Latency</h2><p><span>Median <b>{duration(metrics.median)}</b></span><span>P95 <b>{duration(metrics.p95)}</b></span></p></section>
        <section><h2>Automation</h2><p><span><b>{number.format(metrics.testCases)}</b> cases</span><span><b>{rate(metrics.assertionPassRate)}</b> assertions passed ({metrics.assertionsPassed}/{metrics.assertions})</span></p></section>
      </div>
      <AnalyticsCharts key={scope} metrics={metrics} openHistory={drillDown} />
      <div className="dp-workgrid dp-analytics-rankings">
        <Distribution title="HTTP status distribution" rows={metrics.httpStatuses.map(({ status, count }) => ({ label: String(status), count }))} />
        <Ranked slow rows={metrics.slowest} /><Ranked rows={metrics.failing} />
      </div>
    </> : <Blank icon={<ChartColumnIncreasing size={18} />} title="No executions in this range">Choose a wider date range or execute a request or test in this project.</Blank>)}
    </>}
    </div>
  </div>;
}
