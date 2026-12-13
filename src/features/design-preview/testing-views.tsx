/** Purpose: Presents interactive fixture test suites and regression comparisons in the request workspace. */

import { useId, useRef, useState } from "react";
import { ArrowRightLeft, FlaskConical, LoaderCircle, Play, WandSparkles } from "lucide-react";
import { Button, ExecutionBadge, Tabs } from "@/features/playground/workspace-controls";
import { AssertionEditor, AssertionResults, buildResponseAssertions, type AssertionDraft } from "@/features/playground/workspace-assertions";
import { CodeViewer, CopyButton } from "@/features/playground/workspace-code";
import { evaluateAssertions } from "@/engine/assertions/assertionEngine";
import { compareResponses, type RegressionDifference } from "@/engine/regression/resultComparator";
import type { AssertionResult } from "@/engine/types/assertion.types";
import type { HttpResponse } from "@/engine/types/response.types";
import { fixture, type Draft, type Reply, type SavedRequest } from "./demo-data";
import { ActionButton, Blank, type Notify } from "./preview-controls";
import { focusResult, useSimulation } from "./preview-interactions";

type Case = { name: string; type: string; expected: number; actual: number | null; detail: string };
type Outcome = "PASS" | "FAIL" | "ERROR";
type TestView = "details" | "assertions";

export function TestingView({ draft, saved, reply, revision, staleResponse, markEdited }: {
  draft: Draft; saved?: SavedRequest; reply: Reply; revision: number; staleResponse: boolean; markEdited: (edited: boolean) => void;
}) {
  const [cases, setCases] = useState<Case[]>([]);
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [tab, setTab] = useState<TestView>("details");
  const [assertions, setAssertions] = useState<AssertionDraft[]>([]);
  const [evaluation, setEvaluation] = useState<{ response: HttpResponse; assertions: AssertionDraft[]; results: AssertionResult[] } | null>(null);
  const [error, setError] = useState("");
  const [generationError, setGenerationError] = useState("");
  const [field, setField] = useState("email");
  const [expected, setExpected] = useState("");
  const [negative, setNegative] = useState(true);
  const [generatedFor, setGeneratedFor] = useState("");
  const [operation, setOperation] = useState<"generate" | "run">("generate");
  const [notice, setNotice] = useState("");
  const simulation = useSimulation();
  const busy = simulation.progress !== null;
  const casesHeading = useRef<HTMLHeadingElement>(null);
  const statusField = useRef<HTMLInputElement>(null);
  const runSummary = useRef<HTMLParagraphElement>(null);
  const group = useId();
  const item = cases[selected];
  const outcome = outcomes?.[selected];
  const settings = JSON.stringify([revision, field, expected, negative]);
  const outdated = cases.length > 0 && settings !== generatedFor;
  const staleEvaluation = Boolean(evaluation && (staleResponse || reply.kind !== "response" || evaluation.response !== reply.response || evaluation.assertions !== assertions));
  const runReason = busy ? "A simulation is in progress." : !cases.length ? "Generate cases before running the suite." : outdated ? "Generate cases for the current configuration first." : undefined;
  const assertionReason = !assertions.length ? "Add an assertion first." : reply.kind !== "response" || staleResponse ? "Send the current request before evaluating assertions." : undefined;

  function markRules(nextField: string, nextExpected: string, nextNegative: boolean, nextAssertions = assertions) {
    markEdited(nextField !== "email" || nextExpected !== "" || !nextNegative || nextAssertions.length > 0);
  }

  function generate() {
    if (busy) return;
    if (expected && (!/^\d{3}$/.test(expected) || Number(expected) < 100 || Number(expected) > 599)) {
      setGenerationError("Enter a status between 100 and 599.");
      statusField.current?.focus();
      return;
    }
    const sample = fixture(draft, saved);
    const status = sample.kind === "response" ? sample.response.statusCode : draft.method === "POST" ? 201 : 200;
    const input = field.trim() || "required field";
    const generated = [
      { name: "Accept valid request", type: "Positive", expected: expected ? Number(expected) : status, actual: sample.kind === "response" ? status : null,
        detail: sample.kind === "error" ? sample.message : "Uses the current request definition and its local response fixture." },
      ...(negative ? [
        { name: `Reject missing ${input}`, type: "Negative", expected: 422, actual: 422, detail: `The fixture omits ${input} and returns a validation error.` },
        { name: `Reject invalid ${input} value`, type: "Negative", expected: 422, actual: 400, detail: `The invalid-${input} fixture returns 400. The configured contract expects 422 for invalid input.` },
        { name: "Handle unavailable server", type: "Negative", expected: 503, actual: null, detail: "The unavailable server fixture times out before receiving an HTTP response." },
      ] : []),
    ];
    setOperation("generate");
    setNotice("");
    simulation.start(1, () => {
      setCases(generated); setGeneratedFor(settings);
      setSelected(0); setOutcomes(null); setTab("details"); setGenerationError("");
      setNotice(`${generated.length} ${generated.length === 1 ? "case" : "cases"} generated. Review the cases, then run the demo suite.`);
      focusResult(casesHeading);
    });
  }
  function runSuite() {
    if (runReason) return;
    setOperation("run");
    setNotice("");
    simulation.start(cases.length, () => {
      const next = cases.map((entry): Outcome => entry.actual === null ? "ERROR" : entry.actual === entry.expected ? "PASS" : "FAIL");
      setOutcomes(next);
      setSelected(Math.max(0, next.findIndex((outcome) => outcome !== "PASS")));
      setTab("details");
      const count = (outcome: Outcome) => next.filter((value) => value === outcome).length;
      const errors = count("ERROR");
      setNotice(`Simulation complete. ${count("PASS")} passed, ${count("FAIL")} failed, ${errors} ${errors === 1 ? "error" : "errors"}. Select a case to inspect its result.`);
      focusResult(runSummary);
    });
  }
  function cancelSimulation() {
    simulation.cancel();
    setNotice(operation === "run" ? "Simulated suite canceled." : "Case generation canceled.");
    focusResult(casesHeading);
  }
  function check() {
    if (assertionReason || reply.kind !== "response") return;
    try {
      setEvaluation({ response: reply.response, assertions, results: evaluateAssertions(reply.response, buildResponseAssertions(assertions)).results });
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review the assertion configuration.");
    }
  }
  return <div className="dp-tool-scroll"><div className="dp-tool-wrap">
    <div className="dp-pane-heading dp-tool-heading"><div><h2>Automated tests</h2><p>Generate request cases and inspect results from local fixtures.</p></div><span className="dp-preview-chip">Simulated suite</span></div>
    <div className="dp-workgrid dp-test-grid">
      <section className="dp-workpane" aria-label="Test generation and cases">
        <div className="dp-pane-heading"><div><h2><WandSparkles size={15} /> Generation rules</h2><p>Define inputs independently of response assertions.</p></div>
          <ActionButton reason={busy ? "A simulation is in progress." : undefined} onClick={generate}>{busy && operation === "generate" ? "Generating…" : "Generate cases"}</ActionButton></div>
        <div className="dp-pane-body dp-test-rules">
          <div className="dp-config-grid">
            <label className="dp-field">Required field<input className="studio-control" value={field} disabled={busy} onChange={(event) => {
              setField(event.target.value); markRules(event.target.value, expected, negative);
            }} /></label>
            <label className="dp-field">Positive expected status<input ref={statusField} type="number" min={100} max={599} className="studio-control" value={expected} placeholder="Use fixture status" disabled={busy}
              aria-invalid={Boolean(generationError)} aria-describedby={generationError ? `${group}-status-error` : undefined}
              onWheel={(event) => event.currentTarget.blur()} onChange={(event) => { setExpected(event.target.value); setGenerationError(""); markRules(field, event.target.value, negative); }} />
              {generationError && <span id={`${group}-status-error`} role="alert" className="text-negative">{generationError}</span>}</label>
          </div>
          <label className="dp-check"><input type="checkbox" checked={negative} disabled={busy} onChange={(event) => {
            setNegative(event.target.checked); markRules(field, expected, event.target.checked);
          }} /> Include negative cases</label>
          <div className="dp-pane-toolbar"><h3 ref={casesHeading} tabIndex={-1}><FlaskConical size={15} /> Test cases <span className="dp-count">{cases.length}</span></h3>
            <div className="dp-actions">{busy && <Button onClick={cancelSimulation}>Cancel simulation</Button>}
              <ActionButton variant="primary" reason={runReason} onClick={runSuite}><Play size={14} />Run demo suite</ActionButton></div></div>
          {busy && <p className="dp-result-notice" role="status"><LoaderCircle size={14} className="dp-spinner" />{operation === "generate" ? "Generating fixture cases…" : `Running simulated case ${simulation.progress} of ${cases.length}…`}</p>}
          {notice && <p ref={runSummary} tabIndex={-1} className="dp-help-line" role="status">{notice}</p>}
          {outdated && <p className="dp-help-line text-warning" role="status">Configuration changed. These cases and any results may be outdated. Generate cases again.</p>}
          {cases.length ? <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Case</th><th>Type</th><th>Expected</th><th>Actual</th><th>Result</th></tr></thead><tbody>
            {cases.map((entry, index) => <tr key={entry.name} data-selected={index === selected}>
              <td><button type="button" className="dp-text-button" aria-pressed={index === selected} onClick={() => { setSelected(index); setTab("details"); }}>{entry.name}</button></td>
              <td>{entry.type}</td><td><code>{entry.expected}</code></td><td><code>{outcomes ? entry.actual ?? "Timeout" : "—"}</code></td>
              <td>{outcomes ? <ExecutionBadge status={outcomes[index]} /> : "Ready"}</td></tr>)}
          </tbody></table></div> : <Blank title="No cases generated">Set the generation rules, then generate cases for this request.</Blank>}
        </div>
      </section>
      <section className="dp-workpane" aria-label="Test inspector">
        <div className="dp-tab-line"><Tabs label="Test inspector" group={group} value={tab} items={[["details", "Case details"], ["assertions", "Response assertions"]]} onChange={setTab} /></div>
        <div className="dp-pane-body" role="tabpanel" id={`${group}-panel-${tab}`} aria-labelledby={`${group}-tab-${tab}`}>
          {tab === "details" && (item ? <>
            <div className="dp-pane-toolbar"><h3>{item.name}</h3>{outcome && <ExecutionBadge status={outcome} />}</div>
            <dl className="dp-metadata"><div><dt>Case type</dt><dd>{item.type}</dd></div><div><dt>Expected status</dt><dd><code>{item.expected}</code></dd></div>
              <div><dt>Fixture status</dt><dd><code>{outcome ? item.actual ?? "No response" : "Run the suite"}</code></dd></div></dl>
            <div className="dp-tool-section"><h3>{outcome === "FAIL" || outcome === "ERROR" ? "Why this case did not pass" : "Fixture details"}</h3><p>{item.detail}</p></div>
          </> : <Blank title="Select a test case">Generated cases open their expectations and results here.</Blank>)}
          {tab === "assertions" && <>
            <div className="dp-pane-toolbar"><h3>Latest response checks</h3>
              <ActionButton reason={assertionReason} onClick={check}>Evaluate assertions</ActionButton></div>
            <p className="dp-help-line">{assertionReason ?? "Assertions evaluate the most recent simulated response."}</p>
            <AssertionEditor drafts={assertions} onChange={(next) => { setAssertions(next); setError(""); markRules(field, expected, negative, next); }} limit={8} />
            {error && <p role="alert" className="text-negative">{error}</p>}
            {staleEvaluation && <p className="dp-help-line text-warning" role="status">Previous assertion results may be outdated. Evaluate the current assertions again.</p>}
            {evaluation && <AssertionResults results={evaluation.results} />}
          </>}
        </div>
      </section>
    </div>
  </div></div>;
}

const differenceNames: Record<RegressionDifference["category"], string> = {
  "status-changed": "Status changed", "format-changed": "Format changed", "field-added": "Added", "field-removed": "Removed",
  "type-changed": "Type changed", "array-length-changed": "Array length changed", "value-changed": "Value changed", "response-time-degraded": "Slower",
};

export function RegressionView({ reply, staleResponse, notify }: { reply: Reply; staleResponse: boolean; notify: Notify }) {
  const [baseline, setBaseline] = useState<HttpResponse | null>(null);
  const [compared, setCompared] = useState<{ response: HttpResponse; ignored: string; differences: RegressionDifference[] } | null>(null);
  const [ignored, setIgnored] = useState("");
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const current = reply.kind === "response" ? reply.response : null;
  const stale = compared && (staleResponse || compared.response !== current || compared.ignored !== ignored);
  const currentReason = !current || staleResponse ? "Send the current request to get a fresh response." : undefined;
  const compareReason = currentReason ?? (!baseline ? "Capture a baseline first." : undefined);
  function compare() {
    if (compareReason || !baseline || !current) return;
    try {
      const paths = ignored.split(/[\n,]/).map((value) => value.trim()).filter(Boolean);
      setCompared({ response: current, ignored, differences: compareResponses(baseline, current, { ignoredPaths: paths }) });
      setError("");
      focusResult(heading);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review ignored field paths.");
    }
  }
  return <div className="dp-tool-scroll"><div className="dp-tool-wrap">
    <div className="dp-pane-heading dp-tool-heading"><div><h2><ArrowRightLeft size={15} /> Regression comparison</h2><p>Compare the current simulated response with a captured baseline.</p></div><div className="dp-actions">
      {baseline && <Button variant="quiet" onClick={() => {
        setBaseline(null); setCompared(null); setError("");
        notify("Baseline cleared", "info", () => { setBaseline(baseline); setCompared(compared); });
      }}>Clear baseline</Button>}
      <ActionButton reason={currentReason} onClick={() => {
        setBaseline(current); setCompared(null); setError("");
        notify(baseline ? "Baseline replaced" : "Baseline captured");
      }}>{baseline ? "Replace baseline" : "Capture baseline"}</ActionButton>
      <ActionButton variant="primary" reason={compareReason} onClick={compare}>Compare</ActionButton>
    </div></div>
    <div className="dp-regression-filters"><label className="dp-field">Ignored dynamic paths<input className="studio-control font-mono" value={ignored} placeholder="/user/createdAt, items.*.id"
      onChange={(event) => { setIgnored(event.target.value); setError(""); }} /></label><p className="dp-help-line">Use comma-separated JSON Pointer or dot paths. The baseline and current values remain visible.</p></div>
    <div className="dp-workgrid dp-equal-grid dp-snapshot-grid">
      {([["Baseline", baseline], ["Current response", current]] as const).map(([title, response]) => <section key={title} className="dp-workpane" aria-label={title}>
        <div className="dp-pane-heading"><div><h2>{title}</h2>{response && <p><code>HTTP {response.statusCode}</code> · {response.durationMs} ms{title === "Current response" && staleResponse ? " · May be outdated" : ""}</p>}</div>
          {response && <CopyButton text={JSON.stringify(response.body, null, 2)} label={`Copy ${title.toLowerCase()}`} />}</div>
        {response ? <CodeViewer text={JSON.stringify(response.body, null, 2)} json label={`${title} JSON`} /> : <Blank title={title === "Baseline" ? "No baseline" : "No response"}>{title === "Baseline" ? "Capture a response as the baseline." : "Send the request to see the current response."}</Blank>}
      </section>)}
    </div>
    <section className="dp-workpane" aria-label="Comparison results">
      <div className="dp-pane-heading"><div><h2 ref={heading} tabIndex={-1}>Comparison results</h2><p>{compared && baseline ? `${compared.differences.length} changes · ${compared.response.durationMs - baseline.durationMs} ms difference` : compareReason ?? "Compare both responses to inspect changes."}</p></div>
        {compared && <span className="dp-status" data-tone={stale || compared.differences.some(({ severity }) => severity === "breaking") ? "warning" : "positive"}>{stale ? "May be outdated" : compared.differences.some(({ severity }) => severity === "breaking") ? "Breaking changes" : "No breaking changes"}</span>}</div>
      {error && <p role="alert" className="dp-form-message text-negative">{error}</p>}
      {compared && (compared.differences.length ? <div className="dp-table-wrap"><table className="dp-table dp-regression"><thead><tr><th>Path</th><th>Change</th><th>Baseline</th><th>Current</th></tr></thead><tbody>
        {compared.differences.map((change, index) => <tr key={`${change.path}-${index}`}><td><code>{change.path}</code></td><td>{differenceNames[change.category]}</td>
          <td>{change.previous === undefined ? "—" : <del className="dp-diff-remove"><code>{JSON.stringify(change.previous)}</code></del>}</td>
          <td>{change.current === undefined ? "—" : <ins className="dp-diff-add"><code>{JSON.stringify(change.current)}</code></ins>}</td></tr>)}
      </tbody></table></div> : <p className={`dp-form-message ${stale ? "text-warning" : "text-positive"}`}>The comparison found no matching differences.</p>)}
    </section>
  </div></div>;
}
