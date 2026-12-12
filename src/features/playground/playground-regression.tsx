/**
 * Purpose: Captures a trusted redacted baseline and presents comparisons for the same Playground request.
 */

"use client";

import { useId, useRef, useState } from "react";
import { GitCompareArrows, ScanLine } from "lucide-react";
import { detectRegression, type RegressionResult } from "@/engine/regression/regressionDetector";
import { validateRegressionSnapshot } from "@/engine/regression/resultComparator";
import type { HttpRequest } from "@/engine/types/request.types";
import type { HttpResponse } from "@/engine/types/response.types";
import { SANDBOX_ORIGIN } from "./playground-config";
import { executePlaygroundRequest } from "./playground-request-client";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import { CodeViewer } from "./workspace-code";
import { Button, ConfirmButton, EmptyState, LoadingState, ResultDetails, StatusBadge } from "./workspace-controls";

export const REGRESSION_EXAMPLE_URL = `${SANDBOX_ORIGIN}/api/regression/product`;

const control = "studio-control mt-1 block w-full font-mono";
const severityLabels = { breaking: "Potentially breaking", nonBreaking: "Non-breaking", informational: "Informational" };
const severityStyle = { breaking: "border-l-negative", nonBreaking: "border-l-positive", informational: "border-l-warning" };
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
  return <div className="min-w-0 space-y-2 rounded-md border border-line p-2.5">
    <h3 className="text-sm font-semibold">{title}</h3>
    {response ? <>
      <p className="flex flex-wrap items-center gap-2 font-mono text-xs text-secondary">
        <StatusBadge tone={response.statusCode >= 400 ? "negative" : "neutral"}>HTTP {response.statusCode}</StatusBadge>{response.durationMs.toFixed(1)} ms
      </p>
      <CodeViewer className="max-h-64" json={response.bodyFormat === "json"}
        text={response.bodyFormat === "json" || typeof response.body !== "string" ? JSON.stringify(response.body, null, 2) : response.body || "Empty body"} />
      <ResultDetails label="Response headers"><CodeViewer className="max-h-40" text={response.headers.map(([name, value]) => `${name}: ${value}`).join("\n") || "No headers"} /></ResultDetails>
    </> : <p className="py-3 text-secondary">{title === "Baseline" ? "Capture a response to start." : "Run the same request to compare."}</p>}
  </div>;
}

export function PlaygroundRegression({ response, revision, exampleLoaded, buildRequest, onLoadExample, workspaceId, readOnly = false, environment, scopeKey, onAccessError }: {
  response?: HttpResponse;
  revision: object;
  exampleLoaded: boolean;
  buildRequest: () => HttpRequest;
  onLoadExample: () => boolean;
  workspaceId?: string;
  readOnly?: boolean;
  environment?: EnvironmentScope;
  scopeKey?: string;
  onAccessError?: (status: number) => void;
}) {
  const id = useId();
  const inFlight = useRef(false);
  const [baseline, setBaseline] = useState<{ fingerprint: string; response: HttpResponse; scopeKey?: string } | null>(null);
  const [comparison, setComparison] = useState<{ revision: object; response: HttpResponse; result: RegressionResult } | null>(null);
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
  const differentEnvironment = Boolean(baseline && baseline.scopeKey !== scopeKey);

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
      setBaseline({ fingerprint: identity, response, scopeKey });
      setNotice(baseline ? "Trusted baseline replaced." : "Trusted baseline captured.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the baseline.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function compare() {
    if (!baseline || readOnly || inFlight.current) return;
    inFlight.current = true;
    clearResults();
    setBusy("compare");
    try {
      const request = buildRequest();
      if (await fingerprint(request, scopeKey) !== baseline.fingerprint) {
        throw new Error("The request or environment differs from the baseline. Restore the original configuration or capture a new baseline.");
      }
      const { result: captured, status } = await executePlaygroundRequest(request, workspaceId, environment);
      if (status === 401 || status === 403) onAccessError?.(status);
      if (captured.kind !== "response") throw new Error(`Request execution error: ${captured.message}`);
      const result = detectRegression(baseline.response, captured, {
        ignoredPaths: ignored.split(/\r?\n/).map((path) => path.trim()).filter(Boolean),
        compareValues, toleranceMs: Number(toleranceMs), tolerancePercent: Number(tolerancePercent),
      });
      setComparison({ revision, response: captured, result });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not compare the responses.");
    } finally {
      inFlight.current = false;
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

  return <section className="min-w-0 rounded-lg border border-line bg-panel p-3 sm:p-4" aria-labelledby={id}>
    <h2 id={id} className="studio-section-title">Regression comparison</h2>
    <fieldset disabled={busy !== null} className="mt-3 min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!response} onClick={capture}><ScanLine size={15} aria-hidden="true" />{baseline ? "Replace baseline" : "Capture baseline"}</Button>
        <Button variant="primary" disabled={!baseline || readOnly || differentEnvironment} onClick={compare}><GitCompareArrows size={15} aria-hidden="true" />Run and compare</Button>
        <ConfirmButton disabled={!baseline || busy !== null} title="Clear the trusted baseline?"
          description="Capture another response before running a new comparison." onConfirm={() => { clearResults(); setBaseline(null); }}>Clear baseline</ConfirmButton>
        {baseline && <span className="text-xs text-positive">Trusted baseline captured</span>}
        {differentEnvironment && <span className="text-xs text-warning">Switch back to the baseline environment or capture a new baseline.</span>}
      </div>
      <div className="grid min-w-0 gap-3 rounded border border-line p-3 text-sm lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <label className="min-w-0">Ignored body fields, one path per line
          <textarea className={`${control} font-mono`} rows={3} value={ignored} placeholder={"timestamp\nitems.*.id"} spellCheck={false} onChange={(event) => { setIgnored(event.target.value); clearResults(); }} />
        </label>
        <div className="min-w-0 space-y-3">
          <label className="flex items-center gap-2"><input type="checkbox" className="studio-check" checked={compareValues} onChange={(event) => { setCompareValues(event.target.checked); clearResults(); }} /> Compare response values</label>
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0">Time tolerance (ms)<input className={control} type="number" min="0" value={toleranceMs} onChange={(event) => { setToleranceMs(event.target.value); clearResults(); }} /></label>
            <label className="min-w-0">Time tolerance (%)<input className={control} type="number" min="0" value={tolerancePercent} onChange={(event) => { setTolerancePercent(event.target.value); clearResults(); }} /></label>
          </div>
          <p className="text-xs text-secondary">A slowdown must exceed both tolerances to be reported.</p>
        </div>
      </div>
      <details className="min-w-0 rounded-md border border-line px-3 py-2">
        <summary className="cursor-pointer text-xs font-medium text-secondary">Sandbox demo · development only</summary>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button onClick={() => { if (onLoadExample()) clearResults(); }}>Load Sandbox Example</Button>
          {exampleLoaded && <>
            <Button disabled={readOnly} aria-pressed={version === "baseline"} onClick={() => switchVersion("baseline")}>Use baseline version</Button>
            <Button disabled={readOnly} aria-pressed={version === "modified"} onClick={() => switchVersion("modified")}>Use modified version</Button>
            {version && <span className="text-xs text-secondary">Last selected version: {version}</span>}
          </>}
        </div>
      </details>
    </fieldset>
    {busy && <div className="mt-2"><LoadingState>{busy === "capture" ? "Capturing baseline…" : busy === "compare" ? "Running comparison…" : "Switching sandbox version…"}</LoadingState></div>}
    {notice && <p role="status" className="mt-2 text-sm text-positive">{notice}</p>}
    {error && <p role="alert" className="mt-2 break-words text-sm text-negative">{error}</p>}
    {!baseline ? <EmptyState compact title="No baseline yet" icon={<ScanLine size={18} aria-hidden="true" />}>
      Send the request above and use Capture baseline to save the response for comparison.
    </EmptyState> : <div className="mt-4 grid min-w-0 gap-3 md:grid-cols-2">
      <ResponseSnapshot title="Baseline" response={baseline?.response} />
      <ResponseSnapshot title="Current" response={shown?.response} />
    </div>}
    {stale && <p role="status" className="mt-2 text-warning">Outdated comparison. Run a fresh comparison to review current results.</p>}
    {shown && <div className="mt-4 min-w-0 space-y-2 text-sm">
      <p role="status" className="flex flex-wrap gap-x-4 gap-y-1 rounded bg-background p-3">
        <StatusBadge tone={shown.result.status === "REGRESSION" ? "negative" : shown.result.status === "CHANGED" ? "warning" : "positive"}>{shown.result.status}</StatusBadge>
        <span>Breaking {shown.result.counts.breaking}</span><span>Non-breaking {shown.result.counts.nonBreaking}</span>
        <span>Informational {shown.result.counts.informational}</span>
      </p>
      {shown.result.differences.length === 0 && <p className="text-secondary">No differences under the current comparison settings.</p>}
      <ul className="space-y-2">{shown.result.differences.map((difference, index) => <li key={index} className={`min-w-0 rounded border border-line border-l-4 p-3 ${severityStyle[difference.severity]}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"><strong>{categoryLabels[difference.category]}</strong><code className="min-w-0 break-all">{difference.path}</code><span className="text-xs text-secondary">{severityLabels[difference.severity]}</span></div>
        <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">
          <div className="min-w-0"><p className="mb-1 text-xs">Previous {difference.previousType && `(${difference.previousType})`}</p><CodeViewer className="max-h-64" text={JSON.stringify(difference.previous, null, 2) ?? "Absent"} json={difference.previous !== undefined} /></div>
          <div className="min-w-0"><p className="mb-1 text-xs">Current {difference.currentType && `(${difference.currentType})`}</p><CodeViewer className="max-h-64" text={JSON.stringify(difference.current, null, 2) ?? "Absent"} json={difference.current !== undefined} /></div>
        </div>
      </li>)}</ul>
    </div>}
  </section>;
}
