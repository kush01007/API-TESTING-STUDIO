/**
 * Purpose: Configures, previews, and runs generated tests for the current playground request.
 */

"use client";

import { playgroundHeaders } from "@/features/playground/playground-request-client";
import { beginExecution } from "@/features/playground/execution-client";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronRight, FlaskConical, Play, WandSparkles } from "lucide-react";
import type { HttpRequest, JsonValue, RequestAuth } from "@/engine/types/request.types";
import { checkedPayload } from "@/engine/executor/requestPayload";
import type { SuiteResult, TestResult } from "@/engine/types/result.types";
import type { TestCase } from "@/engine/types/test.types";
import type { ImportedOperation } from "@/lib/imports/openApiMapping";
import { JSON_TYPES, jsonType, MAX_BOUNDARY_LENGTH, MAX_PLAYGROUND_ASSERTIONS, MAX_PLAYGROUND_TESTS, type FieldSettings, type PlaygroundTestConfig } from "@/features/playground/playground-test-config";
import { AuthTestsEditor, authTestRules, emptyAuthTests, type AuthTestsDraft } from "@/features/playground/playground-auth";
import { CodeViewer } from "@/features/playground/workspace-code";
import { Button, Dropdown, EmptyState, ExecutionBadge, ResultDetails, Tabs } from "@/features/playground/workspace-controls";
import { AssertionEditor, AssertionResults, buildResponseAssertions, type AssertionDraft } from "@/features/playground/workspace-assertions";
import { AutomationLibrary, type SavedItem } from "./automation-library";
import { RequestJsonEditor } from "./request-code-editor";
import { Dialog } from "./controls";
import type { BodyMode } from "@/features/workspace/advanced-draft";
import { parseJson } from "@/features/playground/workspace-code";

type TestPreview = Omit<TestCase, "assertions"> & {
  assertions: ({ type: "status"; expected: number } | { type: Exclude<TestCase["assertions"][number]["type"], "status"> })[];
};
type SuiteDefinition = { requestId?: string | null; generation: PlaygroundTestConfig | null; cases: TestCase[]; generated: TestPreview[] };

type FieldDraft = Omit<FieldSettings, "field" | "invalidStatus" | "min" | "max"> & {
  invalidStatus: string;
  min: string;
  max: string;
};

const emptyDraft: FieldDraft = { invalidStatus: "400", min: "", max: "" };
const inputClass = "studio-control w-full font-mono";
const typeChoices = [{ value: "" as const, label: "Any" }, ...JSON_TYPES.map((value) => ({ value, label: value }))];

function defaultDraft(field: string, registrationDefaults: boolean): FieldDraft {
  if (registrationDefaults && field === "email") return { ...emptyDraft, required: true, expectedType: "string", email: true };
  if (registrationDefaults && field === "password") return { ...emptyDraft, required: true, nonEmpty: true, expectedType: "string" };
  return emptyDraft;
}

function detectFields(text: string): [string, JsonValue][] {
  try {
    const body: unknown = JSON.parse(text);
    return body !== null && typeof body === "object" && !Array.isArray(body)
      ? Object.entries(body as Record<string, JsonValue>)
      : [];
  } catch {
    return [];
  }
}

async function postTests<T>(action: "generate" | "run" | "assert", body: unknown, workspaceId?: string, environment?: EnvironmentScope, onAccessError?: (status: number) => void,
  execution?: ReturnType<typeof beginExecution>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/playground/tests/${action}`, {
      method: "POST",
      headers: { ...playgroundHeaders(workspaceId, environment), ...execution?.headers },
      signal: execution?.signal,
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the playground. Check that Next.js is running.");
  }
  const data: { message?: string } = await response.json().catch(() => ({}));
  if (response.status === 401 || response.status === 403) onAccessError?.(response.status);
  if (!response.ok) throw new Error(data.message ?? "The playground could not complete this operation.");
  return data as T;
}

function caseType(test: TestPreview): string {
  if (test.id.startsWith("manual-")) return "Manual";
  if (test.id === "valid-request") return "Positive";
  if (/^At (?:minimum|maximum):/.test(test.name)) return "Boundary · valid";
  if (/^(?:Below minimum|Above maximum):/.test(test.name)) return "Boundary · invalid";
  return "Negative";
}

function formatBody(body: JsonValue | undefined): string {
  return body === undefined || body === "" ? "Empty body" : typeof body === "string" ? body : JSON.stringify(body, null, 2);
}

export function PlaygroundTests({ buildRequest, bodyMode = "json", bodyText, requestKey, registrationDefaults, imported, auth, workspaceId, projectId, requestId, readOnly = false, environment, environmentReady = true, onAccessError }: {
  buildRequest: () => HttpRequest;
  bodyText: string;
  bodyMode?: BodyMode;
  requestKey: string;
  registrationDefaults: boolean;
  imported?: ImportedOperation;
  auth?: RequestAuth;
  workspaceId?: string;
  projectId?: string; requestId?: string;
  readOnly?: boolean;
  environment?: EnvironmentScope;
  environmentReady?: boolean;
  onAccessError?: (status: number) => void;
}) {
  const id = useId();
  const [selected, setSelected] = useState<string>();
  const [includeNegative, setIncludeNegative] = useState(true);
  const [inspector, setInspector] = useState<"details" | "assertions">("details");
  const inFlight = useRef(false);
  const execution = useRef<ReturnType<typeof beginExecution>>(null);
  useEffect(() => () => execution.current?.abort(), []);
  const generatedHeading = useRef<HTMLHeadingElement>(null);
  const inspectorPane = useRef<HTMLElement>(null);
  const [successStatusDraft, setSuccessStatus] = useState(imported ? String(imported.successStatus ?? "") : undefined);
  const [drafts, setDrafts] = useState(() => new Map<string, FieldDraft>(imported?.fields.map(({ field, min, max, ...rule }) => [field, {
    ...rule, min: String(min ?? ""), max: String(max ?? ""), invalidStatus: String(imported.invalidStatus ?? ""),
  }])));
  const [generation, setGeneration] = useState<{ key: string; config: PlaygroundTestConfig | null; tests: TestPreview[] } | null>(null);
  const [saved, setSaved] = useState<SavedItem<SuiteDefinition> | null>(null);
  const [usingSaved, setUsingSaved] = useState(false);
  const [manual, setManual] = useState<TestCase[]>([]);
  const [draftConfig, setDraftConfig] = useState<PlaygroundTestConfig | null | undefined>();
  const [editDefinition, setEditDefinition] = useState<string>();
  const [definitionError, setDefinitionError] = useState("");
  const [runNotice, setRunNotice] = useState("");
  const [evidenceKey, setEvidenceKey] = useState<string>();
  const [lastRun, setLastRun] = useState<SuiteResult | null>(null);
  const [caseResults, setCaseResults] = useState<TestResult[]>([]);
  const [pending, setPending] = useState<{ action: "generate" | "run" | "assert"; testId?: string } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [authScenarios, setAuthScenarios] = useState<{ key: string; draft: AuthTestsDraft } | null>(null);
  const [responseDrafts, setResponseDrafts] = useState<AssertionDraft[]>([]);
  const [applyToSample, setApplyToSample] = useState(false);
  const [responseRun, setResponseRun] = useState<{ key: string; result?: TestResult; error?: string } | null>(null);
  const successStatus = successStatusDraft ?? (auth ? "" : "201");
  const authKey = auth?.type === "api-key" ? JSON.stringify([auth.type, auth.location, auth.name]) : auth?.type ?? "none";
  const authDraft = authScenarios?.key === authKey ? authScenarios.draft : emptyAuthTests;
  const authRules = includeNegative ? authTestRules(auth, authDraft) : undefined;

  const fields = detectFields(bodyText).map(([field, value]) => {
    const type = jsonType(value);
    return { field, type, draft: drafts.get(field) ?? (imported ? { ...emptyDraft, invalidStatus: "" } : defaultDraft(field, registrationDefaults)) };
  });
  const fieldSettings: FieldSettings[] = (includeNegative ? fields : []).flatMap(({ field, type, draft }) => {
    const supportsEmpty = type === "string" || type === "array" || type === "object";
    const supportsBounds = type === "number" || type === "string" || type === "array";
    const nonEmpty = supportsEmpty && draft.nonEmpty;
    const email = type === "string" && draft.email;
    const min = supportsBounds && draft.min !== "" ? Number(draft.min) : undefined;
    const max = supportsBounds && draft.max !== "" ? Number(draft.max) : undefined;
    if (!draft.required && !nonEmpty && !draft.expectedType && !email && min === undefined && max === undefined) return [];
    return [{ field, invalidStatus: Number(draft.invalidStatus), required: draft.required, nonEmpty, expectedType: draft.expectedType, email, min, max }];
  });
  const assertionKey = JSON.stringify([requestKey, responseDrafts]);
  const staleResponseRun = responseRun && responseRun.key !== assertionKey;
  const key = JSON.stringify([requestKey, successStatus, fieldSettings, authRules, applyToSample ? responseDrafts : null]);
  const currentTests = usingSaved && saved ? generation : generation?.key === key ? generation : null;
  const staleEvidence = evidenceKey !== undefined && evidenceKey !== requestKey;
  const validStatus = (value: number) => Number.isInteger(value) && value >= 100 && value <= 599;
  const statusesMissing = !validStatus(Number(successStatus)) || fieldSettings.some((rule) => !validStatus(rule.invalidStatus));
  const resultById = new Map(caseResults.map((result) => [result.testId, result]));

  function editField(field: string, draft: FieldDraft, change: Partial<FieldDraft>) {
    setDrafts((values) => new Map(values).set(field, { ...draft, ...change }));
  }

  async function generate() {
    if (inFlight.current || !environmentReady || statusesMissing) return;
    inFlight.current = true;
    setPending({ action: "generate" });
    setError(null);
    try {
      const config = { request: buildRequest(), successStatus: Number(successStatus), fields: fieldSettings, authRules,
        sampleAssertions: applyToSample ? buildResponseAssertions(responseDrafts) : undefined };
      const { tests } = await postTests<{ tests: TestPreview[] }>("generate", config, workspaceId, environment, onAccessError);
      setGeneration({ key, config, tests });
      setUsingSaved(false);
      setDraftConfig(undefined);
      setCaseResults([]);
      setSelected(tests[0]?.id);
      setInspector("details");
      requestAnimationFrame(() => {
        const heading = generatedHeading.current;
        if (heading?.getClientRects().length) heading.focus();
      });
      setLastRun(null);
    } catch (error) {
      setError({ key, message: error instanceof Error ? error.message : "Could not generate tests." });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  async function run(testId?: string) {
    if (!currentTests || inFlight.current || readOnly || !environmentReady) return;
    inFlight.current = true;
    setPending({ action: "run", testId });
    setError(null);
    setRunNotice("");
    const tracked = beginExecution(workspaceId);
    execution.current = tracked;
    try {
      const configured = usingSaved && saved ? { saved: { id: saved.id, revision: saved.revision, projectId } } : { config: currentTests.config };
      if (testId === undefined) {
        const suite = await postTests<SuiteResult & { runId?: string; historyError?: string }>("run", configured, workspaceId, environment, onAccessError, tracked);
        setLastRun(suite);
        setCaseResults(suite.results);
        setRunNotice(suite.historyError ?? (suite.runId ? "Run saved to history." : ""));
      } else {
        const { result, runId, historyError } = await postTests<{ result: TestResult; runId?: string; historyError?: string }>("run", { ...configured, testId }, workspaceId, environment, onAccessError, tracked);
        setRunNotice(historyError ?? (runId ? "Run saved to history." : ""));
        setCaseResults((previous) => [...previous.filter((item) => item.testId !== testId), result]);
        setLastRun({ results: [result], summary: {
          total: 1, passed: Number(result.status === "PASS"), failed: Number(result.status === "FAIL"),
          errors: Number(result.status === "ERROR"), durationMs: result.durationMs,
        } });
      }
      setEvidenceKey(requestKey);
    } catch (error) {
      setError({ key, message: tracked.signal.aborted ? "Execution cancelled." : error instanceof Error ? error.message : "Could not run the tests." });
    } finally {
      inFlight.current = false;
      execution.current = null;
      setPending(null);
    }
  }

  async function runResponse() {
    if (inFlight.current || !responseDrafts.length || readOnly || !environmentReady) return;
    inFlight.current = true;
    setPending({ action: "assert" });
    setResponseRun(null);
    try {
      const { result } = await postTests<{ result: TestResult }>("assert", {
        request: buildRequest(), assertions: buildResponseAssertions(responseDrafts),
      }, workspaceId, environment, onAccessError);
      setResponseRun({ key: assertionKey, result });
    } catch (problem) {
      setResponseRun({ key: assertionKey, error: problem instanceof Error ? problem.message : "Could not test the response." });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  function inspectCase(testId: string) {
    setSelected(testId);
    setInspector("details");
    requestAnimationFrame(() => {
      const pane = inspectorPane.current;
      if (!pane?.getClientRects().length) return;
      const details = pane.querySelector<HTMLDetailsElement>(".dp-inspect-evidence");
      if (details) details.open = true;
      pane.focus({ preventScroll: true });
      pane.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  const inspected = generation?.tests.find((test) => test.id === selected) ?? generation?.tests[0];
  function openSuite(item: SavedItem<SuiteDefinition>) {
    const definition = item.definition;
    const tests = [...definition.generated, ...definition.cases.map((entry) => ({ ...entry, assertions: [...entry.assertions] }))];
    setSaved(item);
    setUsingSaved(true);
    setManual(definition.cases);
    setDraftConfig(undefined);
    setGeneration({ key, config: definition.generation, tests });
    setSelected(tests[0]?.id);
    setLastRun(null);
    setCaseResults([]);
    setRunNotice("");
    setEvidenceKey(undefined);
  }
  const configuredGeneration = draftConfig === undefined ? currentTests?.config ?? null : draftConfig;
  return <div className="dp-tool-scroll"><div className="dp-tool-wrap">
    <div className="dp-pane-heading dp-tool-heading"><div><h2>Automated tests</h2><p>Generate up to {MAX_PLAYGROUND_TESTS} request cases and inspect real execution results.</p></div></div>
    {workspaceId && projectId && <AutomationLibrary label="test suite" endpoint="automation/suites" workspaceId={workspaceId} projectId={projectId}
      readOnly={readOnly} blocked={pending !== null} selected={saved} saveReason={!configuredGeneration && !manual.length ? "Generate tests or configure manual cases before saving." : undefined}
      definition={() => ({ requestId: saved?.definition.requestId ?? requestId, generation: configuredGeneration, cases: manual, environmentId: environment?.environmentId })}
      onOpen={openSuite} onSaved={(item, mode) => { if (mode === "save") openSuite(item); else setSaved(item); }}
      onClear={() => { setSaved(null); setUsingSaved(false); setGeneration(null); setCaseResults([]); setLastRun(null); }} />}
    {workspaceId && projectId && !readOnly && <div className="dp-pane-toolbar"><Button disabled={pending !== null} onClick={() => {
      setDefinitionError("");
      setEditDefinition(JSON.stringify({ generation: configuredGeneration, cases: manual }, null, 2));
    }}>Edit suite definition</Button>
      {usingSaved && <span>Runs use the saved suite. Generate to replace its generated cases with rules from the active request.</span>}
      {!usingSaved && manual.length > 0 && <span>{manual.length} manual cases. Save the suite to run them.</span>}
    </div>}
    {editDefinition !== undefined && <Dialog title="Edit suite definition" description="Edit generation rules and manual cases. Each manual case needs a name, request and assertions. Save the suite to apply the edits." close={() => setEditDefinition(undefined)} restoreFocus>
      <RequestJsonEditor className="min-h-48 max-h-72 overflow-auto" value={editDefinition} onChange={setEditDefinition} label="Suite definition JSON" />
      {definitionError && <p className="text-negative" role="alert">{definitionError}</p>}
      <div className="dp-dialog-actions">
        <Button onClick={() => {
          try {
            const existing = parseJson(editDefinition) as unknown as { generation?: unknown; cases?: unknown[] };
            if (!Array.isArray(existing.cases)) throw new Error("Use a cases array.");
            const request = buildRequest();
            checkedPayload(request.payload, false);
            const entry = { name: `Manual case ${existing.cases.length + 1}`, request, assertions: [{ type: "status", expected: 200 }] };
            setEditDefinition(JSON.stringify({ ...existing, cases: [...existing.cases, entry] }, null, 2));
          } catch (error) { setDefinitionError(error instanceof Error ? error.message : "Could not add a manual case."); }
        }}>Add case from request</Button>
        <Button onClick={() => setEditDefinition(undefined)}>Cancel</Button>
        <Button variant="primary" onClick={() => {
          try {
            const edit = parseJson(editDefinition) as unknown as { generation?: PlaygroundTestConfig | null; cases?: TestCase[] };
            if (!Array.isArray(edit.cases)) throw new Error("Use a cases array.");
            setDraftConfig(edit.generation ?? null); setManual(edit.cases); setUsingSaved(false); setGeneration(null); setCaseResults([]);
            setLastRun(null); setEditDefinition(undefined);
          } catch (error) { setDefinitionError(error instanceof Error ? error.message : "Invalid JSON."); }
        }}>Apply edits</Button>
      </div>
    </Dialog>}
    <div className="dp-workgrid dp-test-grid">
      <section className="dp-workpane" aria-label="Test generation and cases">
        <div className="dp-pane-heading"><div><h2 id={`${id}-rules`}><WandSparkles size={15} /> Generation rules</h2><p>Define inputs independently of response assertions.</p></div></div>
        <div className="dp-pane-body dp-test-rules">
    {statusesMissing && <p className="mt-1 text-warning">Enter valid expected HTTP statuses (100–599) before generating tests.</p>}

    <fieldset className="dp-test-config" disabled={pending !== null}>
      <div className="dp-test-rule-basics">
      <label className="dp-check"><input type="checkbox" checked={includeNegative} onChange={(event) => setIncludeNegative(event.target.checked)} />Include negative cases</label>
      <label className="dp-test-status">Expected success status
        <input className="studio-control w-20 font-mono" type="number" min="100" max="599" value={successStatus} onChange={(event) => setSuccessStatus(event.target.value)} />
      </label>
      </div>
      {auth && <AuthTestsEditor auth={auth} draft={authDraft} onChange={(draft) => setAuthScenarios({ key: authKey, draft })} />}

      {fields.length === 0 && <p className="text-secondary">{bodyMode === "json"
        ? "Enter a JSON object in the request body to configure field rules."
        : "Field mutations require JSON. Other formats can generate the original sample and authentication cases. For file uploads, use Send or standalone assertions."}</p>}
      {fields.length > 0 && <div className="dp-test-rule-fields">
        {fields.map(({ field, type, draft }) => <details key={field} role="group" aria-label={`Rules for ${field}`}>
          <summary className="dp-text-button">{field || '""'} · {type} · Configure rules</summary>
          <div className="min-w-0">
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-secondary">
              <label className="dp-check"><input type="checkbox" className="studio-check" checked={draft.required ?? false} onChange={(event) => editField(field, draft, { required: event.target.checked })} />Required</label>
              {(type === "string" || type === "array" || type === "object") && <label className="dp-check"><input type="checkbox" className="studio-check" checked={draft.nonEmpty ?? false} onChange={(event) => editField(field, draft, { nonEmpty: event.target.checked })} />Non-empty</label>}
              {type === "string" && <label className="dp-check"><input type="checkbox" className="studio-check" checked={draft.email ?? false} onChange={(event) => editField(field, draft, { email: event.target.checked })} />Email format</label>}
            </div>
          </div>
          <div className="dp-config-grid">
            <div className="dp-field"><span>Expected data type</span>
              <Dropdown label={`Expected data type for ${field}`} options={typeChoices} value={draft.expectedType ?? ""}
                disabled={pending !== null} onChange={(value) => editField(field, draft, { expectedType: value || undefined })} />
            </div>
            <label className="dp-field">Invalid status
              <input className={inputClass} type="number" min="100" max="599" value={draft.invalidStatus} onChange={(event) => editField(field, draft, { invalidStatus: event.target.value })} />
            </label>
            {(type === "number" || type === "string" || type === "array") && (["min", "max"] as const).map((bound) => <label key={bound} className="dp-field">{bound === "min" ? "Minimum" : "Maximum"}{type !== "number" ? " length" : ""}
              <input className={inputClass} type="number" step={type === "number" ? "any" : 1} min={type === "number" ? undefined : 0} max={type === "number" ? undefined : MAX_BOUNDARY_LENGTH} placeholder="Optional" value={draft[bound]} onChange={(event) => editField(field, draft, { [bound]: event.target.value })} />
            </label>)}
          </div>
        </details>)}
      </div>}
    </fieldset>

    <div className="dp-actions">
      <Button variant="primary" disabled={pending !== null || statusesMissing || !environmentReady} onClick={generate}><FlaskConical size={15} aria-hidden="true" />{pending?.action === "generate" ? "Generating…" : "Generate Tests"}</Button>
      <Button disabled={!currentTests || pending !== null || readOnly || !environmentReady} onClick={() => run()}><Play size={14} aria-hidden="true" />{pending?.action === "run" && pending.testId === undefined ? "Running suite…" : "Run All Tests"}</Button>
      {pending?.action === "run" && <Button onClick={() => void execution.current?.cancel()}>Cancel tests</Button>}
      {runNotice && <span role="status">{runNotice}</span>}
      {staleEvidence && caseResults.length > 0 && <span role="status" className="text-warning">Evidence from an earlier request or environment.</span>}
      {readOnly && <span className="text-secondary">An editor role is required to run tests.</span>}
      {generation && !currentTests && <span role="status" className="text-warning">Outdated tests. Generate fresh cases to run them.</span>}
    </div>
    {error?.key === key && <p role="alert" className="rounded-md bg-negative-bg p-2 wrap-anywhere text-negative">{error.message}</p>}
        <div className="dp-pane-toolbar dp-test-case-heading"><h3 ref={generatedHeading} tabIndex={-1}><FlaskConical size={15} /> Test cases <span className="dp-count">{generation?.tests.length ?? 0}</span></h3></div>
    {!currentTests && !pending && !generation && error?.key !== key && <EmptyState compact title="No generated tests yet">
      Generate tests to review sample requests and their expected statuses before running the suite.
    </EmptyState>}
        {lastRun && <p className="dp-result-notice" role="status">{!currentTests || staleEvidence ? "Outdated · " : ""}Last execution · Total {lastRun.summary.total} · {lastRun.summary.passed} passed · {lastRun.summary.failed} failed · {lastRun.summary.errors} errors
          {Boolean(lastRun.summary.cancelled) && ` · ${lastRun.summary.cancelled} cancelled`}{Boolean(lastRun.summary.skipped) && ` · ${lastRun.summary.skipped} skipped`} · {lastRun.summary.durationMs.toFixed(1)} ms</p>}
        {generation && <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Case</th><th>Type</th><th>Expected</th><th>Actual</th><th>Result</th><th>Actions</th></tr></thead><tbody>
          {generation.tests.map((test) => { const result = resultById.get(test.id); const expected = test.assertions.find((assertion) => assertion.type === "status")?.expected;
            return <tr key={test.id} data-selected={inspected?.id === test.id}><td><button className="dp-text-button" type="button" aria-pressed={inspected?.id === test.id} onClick={() => inspectCase(test.id)}>{test.name}</button></td>
              <td>{caseType(test)}</td><td><code>{expected ?? "—"}</code></td><td><code>{result?.response?.statusCode ?? "—"}</code></td>
              <td>{result ? <><ExecutionBadge status={result.status} />{(!currentTests || staleEvidence) && <small className="block text-warning">Outdated</small>}</> : currentTests ? "Ready" : "Outdated"}</td><td><div className="dp-actions"><Button variant="quiet" onClick={() => inspectCase(test.id)}>Inspect</Button><Button variant="quiet" disabled={!currentTests || pending !== null || readOnly || !environmentReady} onClick={() => run(test.id)}>Run test</Button></div></td></tr>;
          })}
        </tbody></table></div>}
        </div>
      </section>
      <section className="dp-workpane" aria-label="Test inspector" ref={inspectorPane} tabIndex={-1}>
        <div className="dp-tab-line"><Tabs label="Test inspector" group={id} value={inspector} items={[["details", "Case details"], ["assertions", "Response assertions"]]} onChange={setInspector} /></div>
        <div className="dp-pane-body" role="tabpanel" id={`${id}-panel-${inspector}`} aria-labelledby={`${id}-tab-${inspector}`}>
          <div hidden={inspector !== "details"}>{inspected ? (() => {const test = inspected; const result = resultById.get(test.id);return <>
            <div className="dp-pane-toolbar"><h3>{test.name}</h3>{result && <ExecutionBadge status={result.status} />}</div>
            {!currentTests && <p className="dp-help-line text-warning">Previous generation and execution evidence. Generate fresh cases before running again.</p>}
            <dl className="dp-metadata">
              <div><dt>Case type</dt><dd>{caseType(test)}</dd></div>
              <div><dt>Expected status</dt><dd><code>{test.assertions.find((assertion) => assertion.type === "status")?.expected ?? "—"}</code></dd></div>
              <div><dt>Actual status</dt><dd><code>{result?.response?.statusCode ?? (result ? "No response" : "Run the suite")}</code></dd></div>
            </dl>
            <details key={test.id} open className="dp-inspect-evidence group mt-2 min-w-0"><summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded py-1 text-xs font-medium text-secondary"><ChevronRight aria-hidden="true" size={14} className="group-open:rotate-90" />{result?.response ? "Inspect request and response" : "Inspect request"}</summary><div className="mt-2 min-w-0">
              {result?.status === "ERROR" && <p className="mb-2 wrap-anywhere text-negative">{result.error.messages.join(" ")}</p>}
              {result && <p className="mb-2 font-mono text-xs text-secondary">Duration {result.durationMs.toFixed(1)} ms</p>}
              {result && result.assertionResults.length > 0 && <div className="mb-2"><AssertionResults results={result.assertionResults} /></div>}
              {!result && test.assertions.length > 1 && <p className="mb-2 text-secondary">{test.assertions.length - 1} additional sample response assertions.</p>}
              <p className="mb-2 wrap-anywhere font-mono text-xs text-secondary">{test.request.method} {test.request.url}
                {test.request.timeoutMs !== undefined && ` · Timeout ${test.request.timeoutMs} ms`}</p>
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <div className="min-w-0"><h5 className="mb-1 text-xs font-medium">Request body</h5><CodeViewer className="max-h-56" text={test.request.body === undefined ? "Empty body" : typeof test.request.body === "string" ? test.request.body : JSON.stringify(test.request.body, null, 2)} json={test.request.body !== undefined && typeof test.request.body !== "string"} /></div>
                {result?.response && <div className="min-w-0"><h5 className="mb-1 text-xs font-medium">Captured response body</h5><CodeViewer className="max-h-56" text={result.response.bodyFormat === "json" ? JSON.stringify(result.response.body, null, 2) : formatBody(result.response.body)} json={result.response.bodyFormat === "json"} /></div>}
              </div>
              {test.request.headers && Object.keys(test.request.headers).length > 0 &&
                <ResultDetails label="Request headers"><CodeViewer text={JSON.stringify(test.request.headers, null, 2)} json className="max-h-56" /></ResultDetails>}
              {result?.response?.headers.length ? <ResultDetails label="Response headers">
                <CodeViewer text={result.response.headers.map(([key, value]) => `${key}: ${value}`).join("\n")} className="max-h-56" />
              </ResultDetails> : null}
            </div></details></>;
          })() : <EmptyState compact title="Select a test case">Generate cases to inspect requests and execution evidence.</EmptyState>}</div>
          <div className="dp-test-assertions" hidden={inspector !== "assertions"}>
      <h2 id={`${id}-assertions`} className="studio-section-title">Response Assertions</h2>
      <p className="text-secondary">Check the current request against expectations you define. This run keeps the request as configured.</p>
      <AssertionEditor drafts={responseDrafts} onChange={setResponseDrafts} limit={MAX_PLAYGROUND_ASSERTIONS} disabled={pending !== null} />
      <label className="flex items-center gap-2 text-secondary">
        <input type="checkbox" className="studio-check" checked={applyToSample} disabled={pending !== null}
          onChange={(event) => setApplyToSample(event.target.checked)} />
        Also apply to the unmodified sample in generated tests (status must match expected success status)
      </label>
      <Button variant="primary" disabled={pending !== null || !responseDrafts.length || readOnly || !environmentReady} onClick={runResponse}>
        <Play size={14} aria-hidden="true" />{pending?.action === "assert" ? "Running assertions…" : "Run response assertions"}
      </Button>
      {staleResponseRun && <p role="status" className="text-warning">Outdated assertion results. Run the response assertions again.</p>}
      {responseRun?.error && <p role="alert" className="wrap-anywhere text-negative"><ExecutionBadge status="ERROR" /> {responseRun.error}</p>}
      {responseRun?.result && <div className="space-y-2">
        <p role="status" className="flex flex-wrap items-center gap-2"><ExecutionBadge status={responseRun.result.status} />
          <span className="font-mono text-xs text-secondary">{responseRun.result.response && `HTTP ${responseRun.result.response.statusCode} · `}{responseRun.result.durationMs.toFixed(1)} ms</span>
        </p>
        {responseRun.result.status === "ERROR" && <p className="wrap-anywhere text-negative">{responseRun.result.error.messages.join(" ")}</p>}
        {responseRun.result.assertionResults.length > 0 && <AssertionResults results={responseRun.result.assertionResults} />}
        {responseRun.result.response && <ResultDetails label="Captured response"><CodeViewer json={responseRun.result.response.bodyFormat === "json"} text={responseRun.result.response.bodyFormat === "json" ? JSON.stringify(responseRun.result.response.body, null, 2) : formatBody(responseRun.result.response.body)} className="max-h-56" /><CodeViewer text={responseRun.result.response.headers.map(([name, value]) => `${name}: ${value}`).join("\n") || "No headers"} className="max-h-56" /></ResultDetails>}
      </div>}

          </div>
        </div>
      </section>
    </div>
  </div></div>;
}

