/**
 * Purpose: Captures a trusted redacted baseline and presents comparisons for the same Playground request.
 */

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { GitCompareArrows, ScanLine } from "lucide-react";
import { detectRegression, type RegressionResult } from "@/engine/regression/regressionDetector";
import { validateRegressionSnapshot } from "@/engine/regression/resultComparator";
import type { HttpRequest } from "@/engine/types/request.types";
import type { HttpResponse } from "@/engine/types/response.types";
import { SANDBOX_ORIGIN } from "@/features/playground/playground-config";
import { executePlaygroundRequest, historyHeaders } from "@/features/playground/playground-request-client";
import { beginExecution } from "@/features/playground/execution-client";
import { useAgent } from "./local-agents";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import { CodeViewer } from "@/features/playground/workspace-code";
import { Button, ConfirmButton, EmptyState, LoadingState, ResultDetails, StatusBadge } from "@/features/playground/workspace-controls";
import { AutomationLibrary, type SavedItem } from "./automation-library";
import { ExecutionExport } from "./report-export";
import { ContractEvidence } from "./contract-entry";
import { AssistantAction } from "./assistant-entry";
import type { RegressionOptions } from "@/engine/regression/resultComparator";
import { playgroundHeaders } from "@/features/playground/playground-request-client";

type SavedBaseline = { response: HttpResponse; options: RegressionOptions };

export const REGRESSION_EXAMPLE_URL = `${SANDBOX_ORIGIN}/api/regression/product`;

const control = "studio-control mt-1 block w-full font-mono";
const severityLabels = { breaking: "Potentially breaking", nonBreaking: "Non-breaking", informational: "Informational" };

const categoryLabels = {
  "status-changed": "HTTP status changed", "format-changed": "Body format changed", "field-added": "Field added",
  "field-removed": "Field removed", "type-changed": "Type changed", "array-length-changed": "Array length changed",
  "value-changed": "Value changed", "response-time-degraded": "Response time exceeded tolerance",
};

async function fingerprint(request: HttpRequest, scopeKey?: string): Promise<string> {
  // Associate the baseline with the complete request without retaining its URL, body, or credentials in the snapshot.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([request, scopeKey])));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function ResponseSnapshot({ title, response }: { title: string; response?: HttpResponse }) {
  return <section className="dp-workpane" aria-label={title}>
    <div className="dp-pane-heading"><div><h2>{title}</h2>{response && <p><code>HTTP {response.statusCode}</code> · {response.durationMs.toFixed(1)} ms</p>}</div></div>
    {response ? <><CodeViewer json={response.bodyFormat === "json"} text={response.bodyFormat === "json" || typeof response.body !== "string" ? JSON.stringify(response.body, null, 2) : response.body || "Empty body"} />
      <ResultDetails label="Response headers"><CodeViewer text={response.headers.map(([name,value]) => `${name}: ${value}`).join("\n") || "No headers"} /></ResultDetails></>
      : <EmptyState compact title={title === "Baseline" ? "No baseline" : "No response"}>{title === "Baseline" ? "Capture a response as the baseline." : "Run the request to compare."}</EmptyState>}
  </section>;
}

export function PlaygroundRegression({ response, revision, exampleLoaded, buildRequest, onLoadExample, workspaceId, projectId, requestId, readOnly = false, environment, scopeKey, onAccessError, sandboxAvailable = true }: {
  response?: HttpResponse;
  revision: object;
  exampleLoaded: boolean;
  sandboxAvailable?: boolean;
  buildRequest: () => HttpRequest;
  onLoadExample: () => boolean;
  workspaceId?: string;
  projectId?: string; requestId?: string;
  readOnly?: boolean;
  environment?: EnvironmentScope;
  scopeKey?: string;
  onAccessError?: (status: number) => void;
}) {
  const id = useId();
  const [filter, setFilter] = useState("all");
  const inFlight = useRef(false);
  const agent = useAgent();
  const execution = useRef<ReturnType<typeof beginExecution>>(null);
  useEffect(() => () => execution.current?.abort(), []);
  const [baseline, setBaseline] = useState<{ fingerprint: string; response: HttpResponse; scopeKey?: string; receipt?: string } | null>(null);
  const [saved, setSaved] = useState<SavedItem<SavedBaseline> | null>(null);
  const [comparison, setComparison] = useState<{ revision: object; response: HttpResponse; result: RegressionResult; runId?: string } | null>(null);
  const [ignored, setIgnored] = useState("");
  const [compareValues, setCompareValues] = useState(true);
  const [toleranceMs, setToleranceMs] = useState("100");
  const [tolerancePercent, setTolerancePercent] = useState("20");
  const [busy, setBusy] = useState<"capture" | "compare" | "version" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState<"baseline" | "modified" | null>(null);
  const shown = comparison;
  const stale = comparison && comparison.revision !== revision;
  const differentEnvironment = Boolean(baseline?.fingerprint && baseline.scopeKey !== scopeKey);
  const visibleDifferences = shown?.result.differences.filter((difference) => filter === "all" || difference.severity === filter) ?? [];
  const validTolerances = [toleranceMs, tolerancePercent].every((value) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0);
  const options = { ignoredPaths: ignored.split(/\r?\n/).map((path) => path.trim()).filter(Boolean), compareValues,
    toleranceMs: Number(toleranceMs), tolerancePercent: Number(tolerancePercent) };

  function clearResults() { setComparison(null); setError(""); setNotice(""); }

  async function capture() {
    if (!response || inFlight.current) return;
    inFlight.current = true;
    setBusy("capture");
    setError("");
    try {
      validateRegressionSnapshot(response);
      const identity = await fingerprint(buildRequest(), scopeKey);
      clearResults();
      const captureReceipt = response.captureReceipt;
      const snapshot = { ...response };
      delete snapshot.captureReceipt;
      delete snapshot.executed;
      if ("runId" in snapshot) delete snapshot.runId;
      if ("historyError" in snapshot) delete snapshot.historyError;
      setBaseline({ fingerprint: identity, response: snapshot, scopeKey, receipt: captureReceipt });
      setNotice(baseline ? "Trusted baseline replaced." : "Trusted baseline captured.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the baseline.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function compare() {
    if (!baseline || readOnly || inFlight.current || !validTolerances || differentEnvironment) return;
    inFlight.current = true;
    clearResults();
    setBusy("compare");
    const tracked = beginExecution(workspaceId, agent?.headers);
    execution.current = tracked;
    try {
      const request = buildRequest();
      // Validate the paths and limits before issuing a potentially state-changing request.
      detectRegression(baseline.response, baseline.response, options);
      if (baseline.fingerprint && await fingerprint(request, scopeKey) !== baseline.fingerprint) {
        throw new Error("The request or environment differs from the baseline. Restore the original configuration or capture a new baseline.");
      }
      if (saved && !baseline.fingerprint || baseline.receipt && projectId && workspaceId) {
        const archive = saved && !baseline.fingerprint ? { id: saved.id, revision: saved.revision } : { receipt: baseline.receipt, snapshot: baseline.response };
        const reply = await fetch("/api/playground/regression", { method: "POST", headers: {
          ...playgroundHeaders(workspaceId, environment), ...historyHeaders(projectId, requestId), ...tracked.headers,
        }, signal: tracked.signal, body: JSON.stringify({ ...archive, projectId, request, options }) });
        if (reply.status === 401 || reply.status === 403) onAccessError?.(reply.status);
        const data = await reply.json();
        if (!reply.ok) throw new Error(data.message ?? "Could not compare the responses.");
        setComparison({ revision, response: data.response, result: data.result, runId: data.runId });
        setNotice(data.historyError ?? "Comparison saved to history.");
        return;
      }
      const { result: captured, status } = await executePlaygroundRequest(request, workspaceId, environment,
        { ...tracked, headers: { ...tracked.headers, ...historyHeaders(projectId, requestId) } });
      if (status === 401 || status === 403) onAccessError?.(status);
      if (captured.kind !== "response") throw new Error(`Request execution error: ${captured.message}`);
      const result = detectRegression(baseline.response, captured, options);
      setComparison({ revision, response: captured, result });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not compare the responses.");
    } finally {
      inFlight.current = false;
      execution.current = null;
      setBusy(null);
    }
  }

  async function switchVersion(next: "baseline" | "modified") {
    if (readOnly || inFlight.current) return;
    inFlight.current = true;
    setBusy("version");
    clearResults();
    try {
      const { result: reply, status } = await executePlaygroundRequest({ url: `${SANDBOX_ORIGIN}/api/regression/version`, method: "POST", body: { version: next } }, workspaceId);
      if (status === 401 || status === 403) onAccessError?.(status);
      if (reply.kind !== "response") throw new Error(`Sandbox version change failed: ${reply.message}`);
      if (reply.statusCode !== 200) throw new Error("Could not switch versions. Restart the sandbox if it was started before the regression routes were added.");
      setVersion(next);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not switch sandbox versions.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  return <div className="dp-tool-scroll"><div className="dp-tool-wrap">
    <div className="dp-pane-heading dp-tool-heading"><div><h2 id={id}><GitCompareArrows size={15} /> Regression comparison</h2><p>Compare a fresh response with a trusted baseline.</p></div></div>
    {workspaceId && projectId && requestId && <AutomationLibrary label="baseline" endpoint="baselines" workspaceId={workspaceId} projectId={projectId} requestId={requestId}
      selected={saved} canDuplicate={false} readOnly={readOnly} blocked={busy !== null}
      saveReason={!validTolerances || !baseline ? "Capture a response and set valid tolerances before saving." : baseline.fingerprint && !baseline.receipt ? "Send the request again and capture fresh evidence to save it." : undefined}
      definition={() => ({ options, ...(baseline?.receipt && { snapshot: baseline.response, receipt: baseline.receipt }) })}
      onOpen={(item) => {
        clearResults(); setSaved(item); setBaseline({ fingerprint: "", response: item.definition.response });
        setIgnored(item.definition.options?.ignoredPaths?.join("\n") ?? "");
        setCompareValues(item.definition.options?.compareValues ?? true);
        setToleranceMs(String(item.definition.options?.toleranceMs ?? 100)); setTolerancePercent(String(item.definition.options?.tolerancePercent ?? 20));
      }} onSaved={(item, mode) => {
        setSaved(item);
        if (mode === "save") { clearResults(); setBaseline({ fingerprint: "", response: item.definition.response }); }
      }} onClear={() => { clearResults(); setSaved(null); setBaseline(null); }} />}
    {!requestId && <p className="dp-help-line">Save this request to keep baselines and comparisons across sessions.</p>}
    <fieldset disabled={busy !== null} className="dp-regression-config">
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!response} onClick={capture}><ScanLine size={15} aria-hidden="true" />{baseline ? "Replace baseline" : "Capture baseline"}</Button>
        <Button variant="primary" disabled={!baseline || readOnly || differentEnvironment || !validTolerances} onClick={compare}><GitCompareArrows size={15} aria-hidden="true" />Run and compare</Button>
        <ConfirmButton disabled={!baseline || busy !== null} title="Clear the trusted baseline?"
          description="Capture another response before running a new comparison." onConfirm={() => { clearResults(); setBaseline(null); }}>Clear baseline</ConfirmButton>
        {baseline && <span className="text-xs text-positive">Trusted baseline captured</span>}
        {differentEnvironment && <span className="text-xs text-warning">Switch back to the baseline environment or capture a new baseline.</span>}
      </div>
      <div className="dp-regression-filters">
        <label className="dp-field">Ignored body fields, one path per line
          <textarea className={`${control} font-mono`} rows={3} value={ignored} placeholder={"timestamp\nitems.*.id"} spellCheck={false} onChange={(event) => { setIgnored(event.target.value); clearResults(); }} />
        </label>
        <div className="min-w-0 space-y-1.5">
          <label className="flex items-center gap-2"><input type="checkbox" className="studio-check" checked={compareValues} onChange={(event) => { setCompareValues(event.target.checked); clearResults(); }} /> Compare response values</label>
          <div className="dp-config-grid">
            <label className="min-w-0">Time tolerance (ms)<input className={control} type="number" min="0" value={toleranceMs} onChange={(event) => { setToleranceMs(event.target.value); clearResults(); }} /></label>
            <label className="min-w-0">Time tolerance (%)<input className={control} type="number" min="0" value={tolerancePercent} onChange={(event) => { setTolerancePercent(event.target.value); clearResults(); }} /></label>
          </div>
          <p className="text-xs text-secondary">A slowdown must exceed both tolerances to be reported.</p>
          {!validTolerances && <p className="text-xs text-warning">Enter nonnegative numbers for both tolerances.</p>}
        </div>
      </div>
      {sandboxAvailable && <details className="min-w-0 rounded-md border border-line px-3 py-2">
        <summary className="cursor-pointer text-xs font-medium text-secondary">Sandbox demo · development only</summary>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button onClick={() => { if (onLoadExample()) clearResults(); }}>Load Sandbox Example</Button>
          {exampleLoaded && <>
            <Button disabled={readOnly} aria-pressed={version === "baseline"} onClick={() => switchVersion("baseline")}>Use baseline version</Button>
            <Button disabled={readOnly} aria-pressed={version === "modified"} onClick={() => switchVersion("modified")}>Use modified version</Button>
            {version && <span className="text-xs text-secondary">Last selected version: {version}</span>}
          </>}
        </div>
      </details>}
    </fieldset>

    {busy && <div className="dp-pane-toolbar"><LoadingState>{busy === "compare" ? "Running comparison…" : "Preparing regression evidence…"}</LoadingState>
      {busy === "compare" && <Button onClick={() => void execution.current?.cancel()}>Cancel comparison</Button>}</div>}
    {notice && <p className="dp-help-line text-positive" role="status">{notice}</p>}
    {error && <p className="dp-form-message text-negative" role="alert">{error}</p>}
    {stale && <p className="dp-result-notice text-warning" role="status">Outdated comparison. Run a fresh comparison.</p>}
    <div className="dp-workgrid dp-equal-grid dp-snapshot-grid"><ResponseSnapshot title="Baseline" response={baseline?.response} /><ResponseSnapshot title="Current response" response={shown?.response ?? response} /></div>
    <section className="dp-workpane" aria-label="Comparison results"><div className="dp-pane-heading"><div><h2>Comparison results</h2><p>{shown ? `${shown.result.differences.length} changes` : "Compare both responses to inspect changes."}</p></div>
      {shown && <StatusBadge tone={stale ? "warning" : shown.result.status === "REGRESSION" ? "negative" : shown.result.status === "CHANGED" ? "warning" : "positive"}>{stale ? "Outdated" : shown.result.status}</StatusBadge>}</div>
      <div className="dp-pane-toolbar dp-regression-results-toolbar"><label className="dp-test-status">Severity<select className="studio-control" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All severities</option>{Object.entries(severityLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {shown && <><p role="status">Breaking {shown.result.counts.breaking} · Non-breaking {shown.result.counts.nonBreaking} · Informational {shown.result.counts.informational}</p>
          <AssistantAction label="Explain differences" prompt={`Explain these regression differences. Separate observations from possible causes.${stale ? " This comparison is outdated." : ""}`}
            attachments={() => [...(saved ? [{ kind: "baseline" as const, id: saved.id, name: saved.name }] : []), { kind: "regression", value: shown.result }]} />
          <ExecutionExport workspaceId={workspaceId} projectId={projectId} id={shown.runId} kind="REGRESSION" description="Last regression comparison" /></>}</div>
        <ContractEvidence workspaceId={workspaceId} projectId={projectId} run={shown?.runId} />
      {shown ? <div className="dp-table-wrap"><table className="dp-table dp-regression"><thead><tr><th>Path</th><th>Change</th><th>Severity</th><th>Baseline</th><th>Current</th></tr></thead><tbody>
        {visibleDifferences.map((difference,index) => <tr key={index}><td><code>{difference.path}</code></td><td>{categoryLabels[difference.category]}</td><td>{severityLabels[difference.severity]}</td>
          <td><del className="dp-diff-remove"><code>{JSON.stringify(difference.previous) ?? "Absent"}</code></del>{difference.previousType && <small>{difference.previousType}</small>}</td>
          <td><ins className="dp-diff-add"><code>{JSON.stringify(difference.current) ?? "Absent"}</code></ins>{difference.currentType && <small>{difference.currentType}</small>}</td></tr>)}
      </tbody></table>{!visibleDifferences.length && <p className="dp-form-message">{shown.result.differences.length ? "No differences match the selected severity." : "No differences under the current comparison settings."}</p>}</div> : <EmptyState compact title="No comparison yet">Capture a baseline, then run and compare.</EmptyState>}
    </section>
  </div></div>;
}

