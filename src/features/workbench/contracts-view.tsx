/** Purpose: Hosts the project contract catalog, version inspector and evidence review in Testing. */

import { useEffect, useRef, useState } from "react";
import { FileCheck2, Plus } from "lucide-react";
import { Button, LoadingState, Notice, ResultDetails, StatusBadge, Tabs } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import { workspaceHeader } from "@/features/workspace/team-data";
import { studioClientHeaders } from "@/features/account/account-client";
import type { ContractCatalog, ContractDetail } from "@/services/contracts";
import type { Issue } from "@/engine/contracts/model";
import { ContractImport, type ContractDraft } from "./contract-import";
import { ContractReview, Impacts, type ContractActions } from "./contract-review";
import { SearchField, Blank, Dialog } from "./controls";
import { AssistantAction } from "./assistant-entry";
import { download } from "./report-export";
import { CoverageReview } from "./coverage-review";

type Props = {
  projectId: string; workspaceId: string; canEdit: boolean; owner: boolean; initial?: string; draft?: ContractDraft; initialVersion?: number;
  requestId?: string; showTests: () => void; open: ContractActions["open"]; notify: (message: string, tone?: "error" | "success") => void;
};
type Section = "overview" | "operations" | "results" | "versions" | "comparison" | "links";
const date = (value: Date) => new Date(value).toLocaleString();
const sections: [Section, string][] = [["overview", "Overview"], ["operations", "Operations"], ["results", "Validation"],
  ["versions", "Versions"], ["comparison", "Compare"], ["links", "Linked resources"]];

function Policy({ data, actions }: { data: ContractDetail; actions: ContractActions }) {
  const { contract } = data;
  const [mode, setMode] = useState(contract.mode);
  const [failViolation, setViolations] = useState(contract.failViolation);
  const [failBreaking, setBreaking] = useState(contract.failBreaking);
  if (!contract.baseline) return <Notice>Approve a baseline to enable automatic validation. You can check retained runs against any version.</Notice>;
  return <fieldset disabled={!actions.editable || actions.busy} className="dp-contract-stack">
    <label className="dp-field">Automatic validation<select className="studio-control" value={mode} onChange={(event) => setMode(event.target.value)}>
      <option value="off">Off</option><option value="report">Report only</option><option value="enforce">Fail runs on violations</option>
    </select></label>
    <label className="dp-check"><input type="checkbox" checked={failViolation} onChange={(event) => setViolations(event.target.checked)} />Fail CLI and GitHub runs on violations</label>
    <label className="dp-check"><input type="checkbox" checked={failBreaking} onChange={(event) => setBreaking(event.target.checked)} />Require a breaking-change check in CI</label>
    {actions.editable && <Button disabled={mode === contract.mode && failViolation === contract.failViolation && failBreaking === contract.failBreaking}
      onClick={() => actions.update({ action: "policy", mode, failViolation, failBreaking })}>Save policy</Button>}
  </fieldset>;
}

function Operations({ data, actions, requestId }: { data: ContractDetail; actions: ContractActions; requestId?: string }) {
  const [query, setQuery] = useState("");
  const [request, setRequest] = useState(requestId ?? "");
  const [operation, setOperation] = useState("");
  const [generation, setGeneration] = useState(false);
  const [page, setPage] = useState(0);
  const operations = data.selected.snapshot.operations.filter((op) => op.key.toLowerCase().includes(query.toLowerCase()));
  const current = data.matches.find((row) => row.id === request);
  const chosen = data.selected.snapshot.operations.find((op) => op.key === (operation || current?.operation));
  const statuses = Object.keys(chosen?.responses ?? {});
  return <div className="dp-contract-stack">
    {actions.editable && <div className="dp-pane-toolbar">
      <label className="dp-field">Saved request<select className="studio-control" value={request} onChange={(event) => { setRequest(event.target.value); setOperation(""); }}>
        <option value="">Select request</option>{data.matches.map((row) => <option key={row.id} value={row.id} disabled={row.linkedElsewhere}>{row.name}{row.linkedElsewhere ? " · linked elsewhere" : ""}</option>)}
      </select></label>
      {current && <><label className="dp-field">Operation<select className="studio-control" disabled={current.direct} value={operation || current.operation} onChange={(event) => setOperation(event.target.value)}>
        <option value="">Choose operation</option>{data.selected.snapshot.operations.map((op) => <option key={op.key}>{op.key}</option>)}
      </select></label>
      <Button disabled={actions.busy || !current.direct && !operation && !current.operation}
        onClick={() => actions.update({ action: current.direct ? "unlink" : "link", requestId: current.id, operation: operation || current.operation })}>
        {current.direct ? "Unlink request" : "Link request"}</Button>
      {chosen && <Button disabled={actions.busy || !!chosen.unsupported.length} onClick={() => setGeneration(true)}>Generate tests</Button>}
      {chosen && <AssistantAction label="Suggest updates with AI" prompt="Review the saved request and suggest tests or adjustments for the documented operation. Identify uncertain details."
        attachments={() => [{ kind: "request", id: current.id, name: current.name }]} />}</>}
    </div>}
    <SearchField label="Search operations" value={query} onChange={(text) => { setPage(0); setQuery(text); }} />
    {generation && current && chosen && <CoverageReview workspaceId={data.workspaceId} projectId={data.projectId}
      versionId={data.selected.id} row={{ key: chosen.key, gaps: [], stale: false,
        requests: [{ ...current, method: chosen.method, url: chosen.path, auth: current.auth && chosen.security.length > 0,
          contract: { kind: "OpenAPI", observedAt: current.observedAt, success: Number(statuses.find((status) => /^2\d\d$/.test(status))) || 200,
            invalid: Number(statuses.find((status) => /^(400|422)$/.test(status))) || undefined } }] }}
      close={() => setGeneration(false)} saved={() => { setGeneration(false); actions.open("Testing", current.id); }} />}
    {operations.slice(page * 30, page * 30 + 30).map((op) => <details key={op.key} className="dp-contract-change">
      <summary><code>{op.key}</code> {op.deprecated && <StatusBadge>Deprecated</StatusBadge>}
        {op.unsupported.length > 0 && <StatusBadge tone="warning">Incomplete</StatusBadge>}</summary>
      <p>{op.description}</p>
      {op.unsupported.map((item) => <Notice key={item}>{item}</Notice>)}
      <p>{op.parameters.length} parameters · {Object.keys(op.responses).join(", ")} · {op.security.length ? "Authentication documented" : "No authentication requirement"}</p>
      <ResultDetails label="Schema"><pre>{JSON.stringify({ request: op.content, responses: op.responses }, null, 2)}</pre></ResultDetails>
      <Impacts data={data} open={actions.open} operation={op.key} />
    </details>)}
    {!operations.length && <p>No matching operations.</p>}
    {operations.length > 30 && <div className="dp-actions"><Button disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
      <Button disabled={(page + 1) * 30 >= operations.length} onClick={() => setPage(page + 1)}>Next</Button></div>}
  </div>;
}

function ValidationResults({ data, actions, page, change, only, setOnly }: {
  data: ContractDetail; actions: ContractActions; page: number; change: (page: number) => void; only: boolean; setOnly: (value: boolean) => void;
}) {
  const [run, setRun] = useState("");
  const checks = data.checks;
  return <div className="dp-contract-stack">
    {actions.editable && <div className="dp-pane-toolbar">
      <label className="dp-field">Retained execution<select className="studio-control" value={run} onChange={(e) => setRun(e.target.value)}>
        <option value="">Choose an execution</option>{data.recent.map((row) => <option key={row.id} value={row.id}>{row.name ?? row.kind} · {date(row.startedAt)}</option>)}
      </select></label>
      <Button disabled={!run || actions.busy} onClick={() => actions.update({ action: "validate", run })}>Validate retained run</Button>
    </div>}
    <label className="dp-check"><input type="checkbox" checked={only} onChange={(event) => setOnly(event.target.checked)} />Violations only</label>
    {!checks.length && <p className="text-secondary">No matching checks on this page. Select retained evidence or enable validation for an approved baseline.</p>}
    {checks.map((item) => <details key={item.id} className="dp-contract-change">
      <summary><StatusBadge tone={item.status === "Violation" ? "negative" : item.status === "Passed" ? "positive" : "warning"}>{item.status}</StatusBadge>
        {item.operation} · {date(item.createdAt)}</summary>
      {(item.issues as unknown as Issue[]).map((issue, index) => <p key={index}>{issue.path} · {issue.message}</p>)}
      <div className="dp-actions"><Button onClick={() => actions.open("Execution", item.runId)}>Open execution</Button>
        {item.status === "Violation" && <AssistantAction label="Explain violation with AI" prompt="Explain the observed contract violation and suggest a test or request correction. Separate hypotheses from evidence."
          attachments={() => [{ kind: "execution", id: item.runId, ...(item.position >= 0 && { caseId: "position:" + item.position }) }]} />}</div>
    </details>)}
    {(page > 1 || data.hasMore) && <div className="dp-actions"><Button disabled={page === 1} onClick={() => change(page - 1)}>Previous</Button>
      <Button disabled={!data.hasMore} onClick={() => change(page + 1)}>Next</Button></div>}
  </div>;
}

export function ContractsView({ projectId, workspaceId, canEdit, owner, initial, initialVersion, draft, requestId, showTests, open, notify }: Props) {
  const [catalog, setCatalog] = useState<ContractCatalog>();
  const [selected, setSelected] = useState(initial ?? "");
  const [importing, setImporting] = useState(!!draft);
  const [version, setVersion] = useState(initialVersion ?? 0);
  const [range, setRange] = useState<{ from: number; to: number }>();
  const [page, setPage] = useState(1);
  const [violations, setViolations] = useState(false);
  const [tab, setTab] = useState<Section>(initialVersion ? "results" : requestId ? "operations" : "overview");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("name");
  const [edit, setEdit] = useState<"edit" | "delete">();
  const [detail, setDetail] = useState<{ key: string; query: string; value: ContractDetail }>();
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const query = new URLSearchParams({ project: projectId, contract: selected, page: String(page), ...(violations && { violations: "1" }),
    ...(version && { version: String(version) }), ...(range && { from: String(range.from), to: String(range.to) }) }).toString();
  const key = query + "/" + refresh;
  const data = detail?.query === query ? detail.value : undefined;
  const active = catalog?.find((item) => item.id === selected);
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<ContractCatalog>("contracts?project=" + projectId, "GET", undefined, controller.signal, workspaceId)
      .then((items) => { if (!controller.signal.aborted) setCatalog(items); })
      .catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [workspaceId, projectId, refresh]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    teamRequest<ContractDetail>("contracts?" + query, "GET", undefined, controller.signal, workspaceId)
      .then((value) => { if (!controller.signal.aborted) setDetail({ key, query, value }); })
      .catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [key, selected, query, workspaceId]);
  function choose(id: string) {
    setSelected(id); setTab(requestId ? "operations" : "overview"); setVersion(0); setPage(1); setViolations(false); setRange(undefined); setError("");
  }
  async function update(body: object) {
    if (!data || lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const result = await teamRequest<{ deleted?: boolean }>("contracts", "POST", { projectId, contract: selected,
        revision: data.contract.updatedAt, version: data.selected.number, ...body }, undefined, workspaceId);
      if (result.deleted) choose("");
      if ("action" in body && body.action === "approve") {
        setRange(undefined);
        setTab("overview");
      }
      if ("action" in body && body.action === "validate") setPage(1);
      setEdit(undefined); setRefresh((n) => n + 1); notify(result.deleted ? "Contract deleted" : "Contract updated");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update the contract."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function exportReport(format: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      const response = await fetch("/api/workspace/contracts?" + query + "&format=" + format,
        { headers: { ...studioClientHeaders(), [workspaceHeader]: workspaceId } });
      if (!response.ok) throw new Error("Could not export the contract. Narrow the report and try again.");
      const url = URL.createObjectURL(await response.blob());
      download(url, "contract." + format);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { setError(e instanceof Error ? e.message : "Export failed."); }
    finally { lock.current = false; setBusy(false); }
  }
  const pending = busy || detail?.key !== key;
  const actions = { update, open, editable: canEdit, busy: pending };
  const items = (catalog ?? []).filter((item) => item.name.toLowerCase().includes(search.toLowerCase()) &&
    (!filter || (filter === "approved") === !!item.baseline)).sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt));
  return <div className="dp-workpage dp-contract-page">
    <div className="dp-pane-toolbar"><Button variant="quiet" onClick={showTests}>Tests</Button>
      <h1><FileCheck2 size={18} /> Contracts</h1>
      {canEdit && <Button variant="primary" onClick={() => setImporting(true)} disabled={busy}><Plus size={14} />{selected ? "Import version" : "Import contract"}</Button>}
    </div>
    {error && <Notice tone="error" action={<Button onClick={() => { setError(""); setRefresh(refresh + 1); }}>Retry</Button>}>{error}</Notice>}
    {!selected && <><div className="dp-pane-toolbar">
      <SearchField label="Search contracts" value={search} onChange={setSearch} />
      <select className="studio-control" aria-label="Baseline filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="">All contracts</option><option value="approved">Approved baseline</option><option value="pending">No baseline</option></select>
      <select className="studio-control" aria-label="Sort contracts" value={sort} onChange={(e) => setSort(e.target.value)}><option value="name">Name</option><option value="date">Recently changed</option></select>
    </div>
    {!catalog ? <LoadingState>Loading contracts…</LoadingState> : !items.length ? <Blank title={catalog.length ? "No matching contracts" : "No contracts yet"}>
      {catalog.length ? "Clear filters to see all contracts." : canEdit ? "Import an OpenAPI specification to review operations and validate retained runs." : "Ask an editor to import a specification."}
    </Blank> : <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Contract</th><th>Operations</th><th>Latest</th><th>Baseline</th><th>Validation</th></tr></thead>
      <tbody>{items.map((item) => <tr key={item.id}><td><button className="dp-text-button" onClick={() => choose(item.id)}>{item.name}</button></td>
        <td>{item.validated}/{item.operations} checked</td><td>v{item.versions[0].number} · {item.versions[0].label}</td><td>{item.baseline ? "v" + item.baseline : "Pending"}</td><td>{item.violations} violations · {item.mode}</td></tr>)}</tbody></table></div>}</>}
    {selected && <div className="dp-pane-toolbar"><Button onClick={() => choose("")}>All contracts</Button>
      <strong>{active?.name}</strong>
      {data?.contract.baseline && <StatusBadge>Baseline v{data.contract.baseline}</StatusBadge>}
      {data && <><select aria-label="Contract version" className="studio-control" value={data.selected.number} onChange={(e) => { setVersion(+e.target.value); setPage(1); }}>
        {data.contract.versions.map((v) => <option key={v.id} value={v.number}>v{v.number} · {v.label}{data.contract.baseline === v.number ? " · Baseline" : ""}</option>)}
      </select>
      <select aria-label="Export contract" className="studio-control" value="" onChange={(event) => void exportReport(event.target.value)}>
        <option value="" disabled>Export</option>{["csv", "json", "pdf"].map((item) => <option value={item} key={item}>{item.toUpperCase()}</option>)}
      </select></>}</div>}
    {selected && !data && !error && <LoadingState>Loading contract…</LoadingState>}
    {data && pending && !error && <p role="status" className="text-secondary">Updating contract…</p>}
    {data && <><Tabs value={tab} group="dp-contract" label="Contract inspector" items={sections} onChange={setTab} />
      <div role="tabpanel" id={"dp-contract-panel-" + tab} aria-labelledby={"dp-contract-tab-" + tab} className="dp-contract-stack">
        {tab === "overview" && <>
          {data.contract.description && <p>{data.contract.description}</p>}
          {data.selected.snapshot.warnings.map((message) => <Notice key={message}>{message}</Notice>)}
          <div className="dp-pane-toolbar"><strong>{data.selected.snapshot.operations.length} operations</strong>
            <span>{new Set(data.counts.filter((row) => ["Passed", "Violation"].includes(row.status)).map((row) => row.operation)).size} checked</span>
            <span>{data.counts.filter((row) => row.status === "Violation").reduce((total, row) => total + row._count, 0)} violations</span>
            {!data.contract.baseline && <StatusBadge>No approved baseline</StatusBadge>}
          </div>
          <p className="text-secondary">OpenAPI {data.selected.snapshot.dialect} · {data.selected.source} {data.selected.revision?.slice(0, 12)} · {date(data.selected.createdAt)}</p>
          {canEdit && <div className="dp-actions"><Button onClick={() => setEdit("edit")}>Edit details</Button>
            {owner && <Button onClick={() => setEdit("delete")}>Delete contract</Button>}
            {data.contract.baseline !== data.selected.number && <Button onClick={() => {
              setRange({ from: data.contract.baseline ?? data.selected.number, to: data.selected.number }); setTab("comparison");
            }}>Review for approval</Button>}</div>}
          <Policy key={data.contract.updatedAt} data={data} actions={actions} />
        </>}
        {tab === "operations" && <Operations data={data} actions={actions} requestId={requestId} />}
        {tab === "results" && <ValidationResults data={data} actions={actions} page={page} change={setPage} only={violations}
          setOnly={(value) => { setViolations(value); setPage(1); }} />}
        {tab === "links" && <Impacts data={data} open={open} />}
        {tab === "comparison" && <ContractReview data={data} actions={actions} compare={(from, to) => setRange({ from, to })} />}
        {tab === "versions" && <>{data.contract.versions.map((item) => <div key={item.id} className="dp-pane-toolbar">
          <Button variant="quiet" onClick={() => { setVersion(item.number); setTab("overview"); }}>v{item.number} · {item.label}</Button>
          <span>{item.source} {item.revision?.slice(0, 12)} · {date(item.createdAt)}</span>
          {data.contract.baseline === item.number && <StatusBadge>Baseline</StatusBadge>}
        </div>)}<h3>Review history</h3>{data.contract.reviews.map((item, i) => <Button key={i} variant="quiet"
          onClick={() => { setRange({ from: item.from, to: item.to }); setTab("comparison"); }}>
          {item.action === "approve" ? "Approved" : "Acknowledged"} v{item.from} → v{item.to} · {new Date(item.date).toLocaleString()}
        </Button>)}</>}
      </div></>}
    {importing && <ContractImport workspaceId={workspaceId} projectId={projectId} existing={active} draft={draft}
      close={() => setImporting(false)} save={(id) => { setImporting(false); choose(id); setRefresh(refresh + 1); notify("Contract version saved"); }} />}
    {edit && data && <Dialog title={edit === "delete" ? "Delete contract" : "Edit contract"} close={() => setEdit(undefined)} locked={busy} restoreFocus>
      <form className="dp-contract-stack" onSubmit={(event) => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void update({ action: edit, name: form.get("name"), description: form.get("description"), confirm: form.get("confirm") });
      }}>
        {edit === "delete" ? <label className="dp-field">Enter {data.contract.name} to remove all versions, links and findings.<input name="confirm" className="studio-control" required /></label>
          : <><label className="dp-field">Name<input name="name" className="studio-control" defaultValue={data.contract.name} required maxLength={100} /></label>
            <label className="dp-field">Description<input name="description" className="studio-control" defaultValue={data.contract.description} maxLength={500} /></label></>}
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" disabled={busy}>{edit === "delete" ? "Delete permanently" : "Save changes"}</Button>
      </form>
    </Dialog>}
  </div>;
}
