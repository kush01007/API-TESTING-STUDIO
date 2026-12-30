/** Purpose: Presents scoped endpoint coverage, gap actions and repeated failures inside Analytics. */

import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { FlaskConical } from "lucide-react";
import { coverageStates, coverageSummary, scenarioNames, type CoveredEndpoint } from "@/engine/coverage/coverage";
import { Button, ExecutionBadge, LoadingState, Notice, ResultDetails, StatusBadge } from "@/features/playground/workspace-controls";
import { historyKinds, historySource, type HistoryKind } from "@/features/workspace/history-data";
import { canRetainWorkspaceData, teamRequest } from "@/features/workspace/team-client";
import { workspaceHeader } from "@/features/workspace/team-data";
import { studioClientHeaders } from "@/features/account/account-client";
import type { Dashboard } from "@/services/coverage";
import { AssistantAction } from "./assistant-entry";
import { Blank, Dialog, SearchField, SearchMatch } from "./controls";
import { CoverageReview } from "./coverage-review";
import { download } from "./report-export";
import { ContractButton, ContractsContext } from "./contract-entry";

type Actions = { openRequest: (id: string, tests?: boolean) => void; openRun: (id: string) => void; canEdit: boolean };
const timestamp = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const percent = (count: number, total: number) => total ? Math.round(100 * count / total) + "%" : "—";
const initial = { method: "", state: "", q: "" };
const pageSize = 30;

function Breakdown({ title, rows }: { title: string; rows: [string, number, number][] }) {
  return <section className="dp-coverage-chart"><h2>{title}</h2>
    {rows.map(([name, count, total]) => <div key={name}><span>{name}</span>
      <span className="dp-coverage-bar" aria-hidden="true"><i style={{ width: percent(count, total) }} /></span>
      <span>{count}/{total}</span></div>)}
  </section>;
}

function CoverageMetrics({ rows, start, end }: { rows: CoveredEndpoint[]; start: string; end: string }) {
  const stats = useMemo(() => {
    const summary = coverageSummary(rows);
    const methods = [...new Set(rows.map((row) => row.method))].sort().map((method): [string, number, number] => {
      const items = rows.filter((row) => row.method === method);
      return [method, items.filter((row) => row.observed).length, items.length];
    });
    const gaps = rows.flatMap((row) => row.gaps);
    const scenarios = scenarioNames.map((scenario): [string, number, number] => {
      const items = gaps.filter((gap) => gap.scenario === scenario);
      return [scenario, items.filter((gap) => gap.covered).length, items.length];
    }).filter(([, , total]) => total);
    const days = [];
    for (let date = Date.parse(start); date <= Date.parse(end); date += 86400000) {
      const label = new Date(date).toISOString().slice(0, 10);
      days.push({ label, count: summary.days[label] ?? 0 });
    }
    return { summary, methods, scenarios, days };
  }, [rows, start, end]);
  const { summary: s, methods, scenarios, days } = stats;
  return <>
    <dl className="dp-analytics-metrics dp-coverage-metrics">
      {[
        ["Known endpoints", s.total, s.tested + " configured · " + s.untested + " untested"],
        ["Execution coverage", percent(s.executed, s.total), s.executed + " tested · " + s.passed + " passed"],
        ["Scenario coverage", percent(s.covered, s.scenarios), s.covered + " of " + s.scenarios + " configured · " + s.exercised + " exercised"],
        ["Assertion coverage", percent(s.asserted, s.total), s.asserted + " endpoints · " + s.stale + " stale"],
      ].map(([name, value, detail]) => <div key={name}><dt>{name}</dt><dd>{value}</dd><small>{detail}</small></div>)}
    </dl>
    <div className="dp-coverage-charts">
      <section className="dp-coverage-chart"><h2>Daily execution coverage</h2>
        <div className="dp-coverage-trend" role="img" aria-label="Distinct endpoints tested per day">
          {days.map(({ label, count }) => <span key={label} title={label + " · " + count + " of " + s.total}
            style={{ "--coverage-height": percent(count, s.total) } as CSSProperties} />)}
        </div>
        <div className="dp-coverage-axis"><span>{start}</span><span>{end}</span></div>
        <ResultDetails label="Daily values">{days.map(({ label, count }) => <p key={label}>{label} · {count} of {s.total} endpoints</p>)}</ResultDetails>
      </section>
      <Breakdown title="Executed by method" rows={methods} />
      <Breakdown title="Configured by scenario" rows={scenarios} />
    </div>
  </>;
}

function EndpointInspector({ row, actions, close, generate }: { row: CoveredEndpoint; actions: Actions; close: () => void; generate: () => void }) {
  const missing = row.gaps.filter((item) => !item.covered);
  return <Dialog title="Endpoint coverage" close={close} restoreFocus className="dp-coverage-inspector">
    <div className="dp-coverage-review">
      <div className="dp-pane-toolbar"><code>{row.key}</code><StatusBadge>{row.status}</StatusBadge></div>
      {row.requests.map(({ id, name, contract }) => <div key={id}>
        <Button variant="quiet" onClick={() => actions.openRequest(id)}>{name}</Button>
        <p className="text-secondary">{contract?.kind ?? "Manual"} {contract?.source} {contract?.file && " · " + contract.file + ":" + contract.line}
          {contract?.revision && " · " + contract.revision.slice(0, 12)}</p>
        {contract?.change && <Notice tone="info">{contract.change === "Modified" ? "Source fingerprint changed. Review linked cases and rerun after updating." : "Missing from the selected files. Check the route before treating it as removed."}
          {contract.latest && " · " + contract.latest.slice(0, 12)}</Notice>}
      </div>)}
      <div className="dp-actions">
        {actions.canEdit && (missing.length > 0 || row.stale) && <Button variant="primary" onClick={generate}>Generate Missing Tests</Button>}
        <Button onClick={() => actions.openRequest(row.requests[0].id, true)}>Open Testing</Button>
        <ContractButton request={row.requests[0].id} />
        <AssistantAction label="Suggest tests with AI" prompt="Suggest reviewable tests for gaps in this request. Ask for missing constraints and avoid assuming expected behavior."
          attachments={() => [{ kind: "request", id: row.requests[0].id, name: row.requests[0].name }]} />
      </div>
      <h3>Configured checks</h3>
      <p>{row.assertions.length ? row.assertions.join(" · ") : "No response assertions. Add a status or response assertion in Testing."}</p>
      {row.suites.map((suite) => <p key={suite.id}>{suite.workflow ? "Workflow" : "Suite"} · {suite.name} · {suite.count} checks</p>)}
      {row.notRun > 0 && <p className="text-warning">{row.notRun} cases without matching evidence for this revision and range.
        {row.neverRun > 0 && " " + row.neverRun + " have no retained executions for this revision."}</p>}
      <h3>Scenarios</h3>
      <div className="dp-coverage-gaps">{row.gaps.map(({ label, covered, executed }) => <div key={label}>
        <span>{label}</span><StatusBadge tone={executed ? "positive" : covered ? "neutral" : "warning"}>{executed ? "Executed" : covered ? "Configured" : "Missing"}</StatusBadge>
      </div>)}</div>
      <h3>Recent evidence</h3>
      {row.last && <p>Last response · {timestamp(row.last)}</p>}
      {!row.evidence.length && <p className="text-secondary">No matching retained evidence in this range.</p>}
      {row.evidence.map((item) => <div key={item.id + "/" + item.position} className="dp-pane-toolbar">
        <Button variant="quiet" onClick={() => actions.openRun(item.id)}>{timestamp(item.date)} · {historyKinds[item.kind as HistoryKind]}</Button>
        <span>{historySource(item.source)} · {item.environment ?? "No environment"}</span>
        <ExecutionBadge status={item.status as "PASS" | "FAIL" | "ERROR" | "SKIPPED" | "CANCELLED"} />
      </div>)}
    </div>
  </Dialog>;
}

function Failures({ groups, openRun }: { groups: Dashboard["groups"]; openRun: Actions["openRun"] }) {
  const [page, setPage] = useState(0);
  return <section className="dp-coverage-failures">
    <h2>Failure groups</h2>
    {!groups.length && <p className="text-secondary">No matching failures in retained history.</p>}
    {groups.slice(page * pageSize, (page + 1) * pageSize).map(({ latest, count, first, prior, recent, intermittent, failures }) =>
      <details key={latest.id + "/" + latest.position}>
        <summary><strong>{latest.diagnosis?.category}</strong> · {latest.name} · {count} {count === 1 ? "occurrence" : "occurrences"}
          {intermittent && <StatusBadge tone="warning">Suspected intermittent</StatusBadge>}</summary>
        <p>{latest.endpoint || "Unknown endpoint"} · {historySource(latest.source)} · {latest.environment ?? "No environment"}</p>
        <p>First {timestamp(first)} · Latest {timestamp(latest.date)} · {prior ? "Previous pass " + timestamp(prior.date) : "No comparable earlier pass"}</p>
        <div className="dp-actions"><Button onClick={() => openRun(latest.id)}>Open execution</Button>
          {prior && <Button onClick={() => openRun(prior.id)}>Open previous pass</Button>}
          {recent.map((item, i) => <button key={i} title={timestamp(item.date)} onClick={() => openRun(item.id)}>
            <ExecutionBadge status={item.status as "PASS" | "FAIL" | "ERROR"} /></button>)}</div>
        {count > 1 && <ResultDetails label="All occurrences">{failures.map((item, i) => <Button key={i} variant="quiet" onClick={() => openRun(item.id)}>{timestamp(item.date)}</Button>)}</ResultDetails>}
      </details>)}
    <Pagination count={groups.length} page={page} change={setPage} />
  </section>;
}

function Pagination({ count, page, change }: { count: number; page: number; change: (page: number) => void }) {
  return count > pageSize ? <div className="dp-pane-toolbar"><Button disabled={!page} onClick={() => change(page - 1)}>Previous</Button>
    <span>{page + 1} of {Math.ceil(count / pageSize)}</span>
    <Button disabled={(page + 1) * pageSize >= count} onClick={() => change(page + 1)}>Next</Button></div> : null;
}

export function CoverageView({ workspaceId, projectId, query, start, end, actions, notify, refresh }: {
  workspaceId: string; projectId: string; query: string; start: string; end: string; actions: Actions;
  notify: (text: string, tone?: "error" | "success") => void; refresh: number;
}) {
  const [environment, setEnvironment] = useState("");
  const openContract = useContext(ContractsContext);
  const [filters, setFilters] = useState(initial);
  const [sort, setSort] = useState<"key" | "status" | "last" | "notRun">("key");
  const [reverse, setReverse] = useState(false);
  const [page, setPage] = useState(0);
  const [reply, setReply] = useState<{ scope: string; key: string; data?: Dashboard; error?: string }>();
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<CoveredEndpoint>();
  const [review, setReview] = useState(false);
  const [exporting, setExporting] = useState(false);
  const controller = useRef<AbortController>(null);
  const params = query + (environment ? "&environment=" + environment : "");
  const scope = workspaceId + "/" + params;
  const key = scope + "/" + refresh + "/" + revision;
  const data = reply?.scope === scope ? reply.data : undefined;
  const current = reply?.key === key && !reply.error;
  useEffect(() => {
    const signal = new AbortController();
    teamRequest<Dashboard>("coverage?" + params, "GET", undefined, signal.signal, workspaceId)
      .then((data) => { if (!signal.signal.aborted) setReply({ key, scope, data }); })
      .catch((cause) => {
        if (signal.signal.aborted) return;
        setReply((previous) => ({ key, scope, data: canRetainWorkspaceData(cause) && previous?.scope === scope ? previous.data : undefined,
          error: cause instanceof Error ? cause.message : "Could not load coverage." }));
      });
    return () => { signal.abort(); controller.current?.abort(); };
  }, [key, params, scope, workspaceId]);
  const rows = useMemo(() => (data?.endpoints ?? []).filter((item) =>
    (!filters.method || item.method === filters.method) && (!filters.state || item.status === filters.state)
    && item.key.toLowerCase().includes(filters.q.toLowerCase())).sort((a, b) => {
    const order = sort === "notRun" ? a.notRun - b.notRun : String(a[sort] ?? "").localeCompare(String(b[sort] ?? ""));
    return (reverse ? -order : order) || a.key.localeCompare(b.key);
  }), [data, filters, sort, reverse]);
  function change(next: typeof initial) { setPage(0); setFilters(next); }
  async function exportReport(format: string) {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request; setExporting(true);
    try {
      const response = await fetch("/api/workspace/coverage?" + params + "&" + new URLSearchParams({ ...filters, format }),
        { headers: { ...studioClientHeaders(), [workspaceHeader]: workspaceId }, signal: request.signal });
      if (!response.ok) throw new Error((await response.json()).message ?? "Could not export coverage.");
      const blob = await response.blob();
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      download(url, "coverage." + format);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (cause) {
      if (!request.signal.aborted) notify(cause instanceof Error ? cause.message : "Export failed.", "error");
    } finally { controller.current = null; setExporting(false); }
  }
  if (!data) return reply?.key === key && reply.error ? <Notice tone="error" action={<Button onClick={() => { setEnvironment(""); setRevision(revision + 1); }}>Retry</Button>}>{reply.error}</Notice> : <LoadingState>Loading coverage…</LoadingState>;
  const groups = data.groups.filter(({ latest }) => (!filters.method || latest.endpoint.startsWith(filters.method + " "))
    && latest.endpoint.toLowerCase().includes(filters.q.toLowerCase()));
  return <>
    <div className="dp-pane-toolbar dp-coverage-controls">
      <SearchField label="Search endpoint routes" value={filters.q} onChange={(q) => change({ ...filters, q })} />
      <select aria-label="Coverage environment" className="studio-control" value={environment} onChange={(event) => { setEnvironment(event.target.value); setPage(0); }}>
        <option value="">All environments</option><option value="none">No environment</option>
        {data.environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select aria-label="Coverage method" className="studio-control" value={filters.method} onChange={(event) => change({ ...filters, method: event.target.value })}>
        <option value="">All methods</option>{[...new Set(data.endpoints.map((row) => row.method))].sort().map((method) => <option key={method}>{method}</option>)}
      </select>
      <select aria-label="Coverage status" className="studio-control" value={filters.state} onChange={(event) => change({ ...filters, state: event.target.value })}>
        <option value="">All states</option>{coverageStates.map((state) => <option key={state}>{state}</option>)}
      </select>
      <Button onClick={() => { setEnvironment(""); change(initial); }}>Clear filters</Button>
      <select aria-label="Export coverage and failures" className="studio-control" value="" disabled={exporting || !current} onChange={(event) => void exportReport(event.target.value)}>
        <option value="" disabled>{exporting ? "Exporting…" : "Export coverage"}</option>
        {["csv", "json", "pdf"].map((format) => <option key={format} value={format}>{format.toUpperCase()}</option>)}
      </select>
    </div>
    {!current && (reply?.key === key && reply.error
      ? <Notice tone="error" action={<Button onClick={() => setRevision(revision + 1)}>Retry</Button>}>{reply.error} Showing last loaded values.</Notice>
      : <p className="dp-analytics-update" role="status">Refreshing coverage… Showing last loaded values.</p>)}
    <p className="dp-help-line">Saved routes only · Inventory may be partial. Configuration reflects current suites and workflows. Execution uses retained tests, assertions and regressions in this range. Monitoring and plain sends are excluded from coverage.</p>
    {data.limited && <Notice>Partial sample. Narrow the range or project. Limits apply to requests, definitions and retained evidence.</Notice>}
    {data.coverage.length > 0 && <ResultDetails label="Contract operation coverage">
      {data.coverage.map((item) => <div className="dp-pane-toolbar" key={item.id}>
        <Button variant="quiet" onClick={() => openContract?.({ id: item.id })}>{item.name} · v{item.version} {item.approved ? "baseline" : "draft"}</Button>
        <span>{item.registered}/{item.total} registered · {item.validated}/{item.total} checked in range</span>
      </div>)}
    </ResultDetails>}
    {!!(data.unknown || data.unmatched) && <p className="text-secondary">{data.unknown} incomplete requests · {data.unmatched} unmatched history entries excluded</p>}
    {rows.length ? <>
      <CoverageMetrics rows={rows} start={start} end={end} />
      <section className="dp-coverage-table"><h2>Endpoints · {rows.length}</h2>
        <div className="dp-table-wrap"><table className="dp-table"><thead><tr>
          {([["key", "Endpoint"], ["status", "State"], ["notRun", "Not run"], ["last", "Last response"]] as const).map(([field, title]) =>
            <th key={field} aria-sort={field === sort ? reverse ? "descending" : "ascending" : undefined}>
              <button onClick={() => { setReverse(sort === field && !reverse); setSort(field); setPage(0); }}>{title}{sort === field && (reverse ? " ↓" : " ↑")}</button>
            </th>)}<th>Scenarios</th><th>Checks</th>
        </tr></thead><tbody>{rows.slice(page * pageSize, (page + 1) * pageSize).map((row) =>
          <tr key={row.key}><td><button className="dp-text-button" onClick={() => { setSelected(row); setReview(false); }}>
            <SearchMatch text={row.key} query={filters.q} /></button><small>{[...new Set(row.requests.map((item) => item.contract?.kind ?? "Manual"))].join(" · ")}</small></td>
            <td><StatusBadge tone={row.status === "Covered" ? "positive" : row.stale ? "warning" : "neutral"}>{row.status}</StatusBadge></td>
            <td>{row.notRun}</td><td>{row.last ? timestamp(row.last) : "—"}</td>
            <td>{row.gaps.filter((gap) => gap.covered).length}/{row.gaps.length}</td><td>{row.cases.length}</td>
          </tr>)}</tbody></table></div>
        <Pagination count={rows.length} page={page} change={setPage} />
      </section>
    </> : <Blank icon={<FlaskConical size={18} />} title={data.endpoints.length ? "No matching endpoints" : "No known endpoints"}>
      {data.endpoints.length ? "Clear filters or search for another route." : "Save a request or import reviewed routes to build the inventory."}
    </Blank>}
    {data.groups.length >= data.groupLimit && <Notice>Showing up to 500 failure groups. Narrow the range for more detail.</Notice>}
    <Failures key={scope + filters.q + filters.method} groups={groups} openRun={actions.openRun} />
    {current && selected && data.endpoints.includes(selected) && (review ? <CoverageReview row={selected} workspaceId={workspaceId} projectId={projectId} close={() => setSelected(undefined)}
      saved={(name) => { setSelected(undefined); notify("Saved tests in " + name); setRevision(revision + 1); }} />
      : <EndpointInspector row={selected} actions={actions} close={() => setSelected(undefined)} generate={() => setReview(true)} />)}
  </>;
}
