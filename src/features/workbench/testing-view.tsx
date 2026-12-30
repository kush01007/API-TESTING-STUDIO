/**
 * Purpose: Configures, previews, and runs generated tests for the current playground request.
 */

"use client";

import { historyHeaders, playgroundHeaders } from "@/features/playground/playground-request-client";
import { beginExecution } from "@/features/playground/execution-client";
import { useAgent } from "./local-agents";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronRight, FlaskConical, Play, WandSparkles } from "lucide-react";
import type { HttpRequest, JsonValue, RequestAuth } from "@/engine/types/request.types";
import { teamRequest } from "@/features/workspace/team-client";
import { AssertionTable } from "./assertion-table";
import { SuiteEditor } from "./suite-editor";
import { diagnose } from "@/engine/coverage/diagnosis";
import { Finding } from "./diagnosis";
import { ContractEvidence } from "./contract-entry";
import type { SuiteResult, TestResult } from "@/engine/types/result.types";
import type { TestCase } from "@/engine/types/test.types";
import type { ImportedOperation } from "@/lib/imports/openApiMapping";
import { JSON_TYPES, jsonType, MAX_BOUNDARY_LENGTH, MAX_PLAYGROUND_ASSERTIONS, type FieldSettings, type PlaygroundTestConfig } from "@/features/playground/playground-test-config";
import { AuthTestsEditor, authTestRules, emptyAuthTests, type AuthTestsDraft } from "@/features/playground/playground-auth";
import { CodeViewer } from "@/features/playground/workspace-code";
import { Button, Dropdown, EmptyState, ExecutionBadge, ResultDetails, Tabs } from "@/features/playground/workspace-controls";
import { AssertionResults, buildResponseAssertions, type AssertionDraft } from "@/features/playground/workspace-assertions";
import { AutomationLibrary, type SavedItem } from "./automation-library";
import { Dialog } from "./controls";
import { ExecutionExport } from "./report-export";
import { AssistantAction } from "./assistant-entry";
import type { BodyMode } from "@/features/workspace/advanced-draft";
import { AiTesting } from "./ai-testing";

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

export function PlaygroundTests({ buildRequest, bodyMode = "json", bodyText, requestKey, registrationDefaults, imported, auth, workspaceId, projectId, requestId, readOnly = false, environment, environmentReady = true, onAccessError, response, onImported, aiEntry = 0, assertionsView = false }: {
  assertionsView?: boolean;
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
  response?: { statusCode: number; body: JsonValue };
  onImported?: () => void;
  aiEntry?: number;
}) {
  const id = useId();
  const [selected, setSelected] = useState<string>();
  const [includeNegative, setIncludeNegative] = useState(true);
  const [inspector, setInspector] = useState<"request" | "response" | "assertions">("request");
  const inFlight = useRef(false);
  const agent = useAgent();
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
  const [chosenMode, setChosenMode] = useState<{ intent: number; mode: "rules" | "ai" }>({ intent: 0, mode: "rules" });
  const mode = chosenMode.intent === aiEntry ? chosenMode.mode : "ai";
  const setMode = (mode: "rules" | "ai") => setChosenMode({ intent: aiEntry, mode });
  const [aiOpened, setAiOpened] = useState(false);
  const [confirmRun, setConfirmRun] = useState<{ id?: string; generate?: boolean }>();
  const [editDefinition, setEditDefinition] = useState<"suite" | "assertions">();
  const [filter, setFilter] = useState("all");
  const [rulesOpen, setRulesOpen] = useState(true);
  const [runNotice, setRunNotice] = useState("");
  const [evidenceKey, setEvidenceKey] = useState<string>();
  const [lastRun, setLastRun] = useState<(SuiteResult & { runId?: string; single?: boolean }) | null>(null);
  const [caseResults, setCaseResults] = useState<TestResult[]>([]);
  const [caseReports, setCaseReports] = useState<Record<string, { id?: string; position?: number }>>({});
  const [pending, setPending] = useState<{ action: "generate" | "run" | "assert"; testId?: string } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [authScenarios, setAuthScenarios] = useState<{ key: string; draft: AuthTestsDraft } | null>(null);
  const [responseDrafts, setResponseDrafts] = useState<AssertionDraft[]>([]);
  const [applyToSample, setApplyToSample] = useState(false);
  const [responseRun, setResponseRun] = useState<{ key: string; result?: TestResult; error?: string; runId?: string } | null>(null);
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

  async function generate(andRun = false, confirmed = false) {
    if (inFlight.current || !environmentReady || statusesMissing) return;
    inFlight.current = true;
    setPending({ action: "generate" });
    setError(null);
    try {
      const config = { request: buildRequest(), successStatus: Number(successStatus), fields: fieldSettings, authRules,
        sampleAssertions: applyToSample ? buildResponseAssertions(responseDrafts) : undefined };
      if (andRun && !confirmed && !["GET", "HEAD", "OPTIONS"].includes(config.request.method)) {
        setConfirmRun({ generate: true });
        return;
      }
      const { tests } = await postTests<{ tests: TestPreview[] }>("generate", config, workspaceId, environment, onAccessError, agent?.local ? beginExecution(workspaceId, agent.headers) : undefined);
      const generated = { key, config, tests };
      setGeneration(generated);
      setRulesOpen(false);
      setFilter("all");
      setUsingSaved(false);
      setCaseResults([]);
      setCaseReports({});
      setSelected(tests[0]?.id);
      setInspector("request");
      requestAnimationFrame(() => {
        const heading = generatedHeading.current;
        if (heading?.getClientRects().length) heading.focus();
      });
      setLastRun(null);
      if (andRun) {
        inFlight.current = false;
        await run(undefined, false, generated);
      }
    } catch (error) {
      setError({ key, message: error instanceof Error ? error.message : "Could not generate tests." });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  async function run(testId?: string, confirmed = false, fresh?: NonNullable<typeof generation>) {
    const active = fresh ?? currentTests;
    if (!active || inFlight.current || readOnly || !environmentReady) return;
    if (!confirmed && active.tests.some((test) => (!testId || test.id === testId) && test.origin === "ai"
      && !["GET", "HEAD", "OPTIONS"].includes(test.request.method))) {
      setConfirmRun({ id: testId });
      return;
    }
    inFlight.current = true;
    setPending({ action: "run", testId });
    setError(null);
    setRunNotice("");
    const executionTracker = beginExecution(workspaceId, agent?.headers);
    const tracked = { ...executionTracker, headers: { ...executionTracker.headers, ...historyHeaders(projectId, requestId) } };
    execution.current = tracked;
    try {
      const configured = !fresh && usingSaved && saved ? { saved: { id: saved.id, revision: saved.revision, projectId } } : { config: active.config };
      if (testId === undefined) {
        const suite = await postTests<SuiteResult & { runId?: string; historyError?: string }>("run", configured, workspaceId, environment, onAccessError, tracked);
        setLastRun(suite);
        setCaseResults(suite.results);
        setCaseReports(Object.fromEntries(suite.results.map((result, index) => [result.testId, { id: suite.runId, position: index + 1 }])));
        setRunNotice(suite.historyError ?? (suite.runId ? "Run saved to history." : ""));
      } else {
        const { result, runId, historyError } = await postTests<{ result: TestResult; runId?: string; historyError?: string }>("run", { ...configured, testId }, workspaceId, environment, onAccessError, tracked);
        setRunNotice(historyError ?? (runId ? "Run saved to history." : ""));
        setCaseResults((previous) => [...previous.filter((item) => item.testId !== testId), result]);
        setCaseReports((previous) => ({ ...previous, [testId]: { id: runId } }));
        setLastRun({ runId, single: true, results: [result], summary: {
          total: 1, passed: Number(result.status === "PASS"), failed: Number(result.status === "FAIL"),
          errors: Number(result.status === "ERROR"), durationMs: result.durationMs,
        } });
      }
      setEvidenceKey(requestKey);
      setInspector("response");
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
    const tracked = beginExecution(workspaceId, agent?.headers);
    execution.current = tracked;
    try {
      const { result, runId, historyError } = await postTests<{ result: TestResult; runId?: string; historyError?: string }>("assert", {
        request: buildRequest(), assertions: buildResponseAssertions(responseDrafts),
      }, workspaceId, environment, onAccessError, { ...tracked, headers: { ...tracked.headers, ...historyHeaders(projectId, requestId) } });
      setResponseRun({ key: assertionKey, result, runId });
      if (historyError) setRunNotice(historyError);
    } catch (problem) {
      setResponseRun({ key: assertionKey, error: problem instanceof Error ? problem.message : "Could not test the response." });
    } finally {
      inFlight.current = false;
      execution.current = null;
      setPending(null);
    }
  }

  function inspectCase(testId: string) {
    setSelected(testId);
    setInspector("request");
    requestAnimationFrame(() => {
      const pane = inspectorPane.current;
      if (!pane?.getClientRects().length) return;
      pane.focus({ preventScroll: true });
      pane.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  const visibleCases = generation?.tests.filter((test) => filter === "all" || (resultById.get(test.id)?.status ?? "Not run") === filter);
  const inspected = visibleCases?.find((test) => test.id === selected) ?? visibleCases?.[0];
  function openSuite(item: SavedItem<SuiteDefinition>) {
    const definition = item.definition;
    const tests = [...definition.generated, ...definition.cases.map((entry) => ({ ...entry, assertions: [...entry.assertions] }))];
    setSaved(item);
    setRulesOpen(false);
    setFilter("all");
    setUsingSaved(true);
    setManual(definition.cases);
    setGeneration({ key, config: definition.generation, tests });
    setSelected(tests[0]?.id);
    setLastRun(null);
    setCaseResults([]);
    setCaseReports({});
    setRunNotice("");
    setEvidenceKey(undefined);
  }
  const configuredGeneration = currentTests?.config ?? null;
  const suiteEditor = editDefinition && workspaceId && projectId && <SuiteEditor name={editDefinition === "suite" ? saved?.name ?? "" : ""}
    initial={editDefinition === "suite" ? { generation: configuredGeneration, cases: manual } : {
      generation: null, cases: [{ id: "manual-1", name: "Response assertions", request: buildRequest(), assertions: buildResponseAssertions(responseDrafts) }],
    }} buildRequest={buildRequest} close={() => setEditDefinition(undefined)} save={async (name, definition) => {
      const existing = editDefinition === "suite" && saved;
      const item = await teamRequest<SavedItem<SuiteDefinition>>("automation/suites", "POST", {
        projectId, name, ...(existing && { id: existing.id, revision: existing.revision }),
        definition: { ...definition, local: agent?.local, requestId: existing ? existing.definition.requestId : requestId, environmentId: environment?.environmentId },
      }, undefined, workspaceId);
      openSuite(item);
      setMode("rules");
    }} />;
  return <div className="dp-tool-scroll dp-testing"><div className="dp-tool-wrap">
    {suiteEditor}
    <div hidden={!assertionsView} className="dp-test-assertions">
      <h2 id={`${id}-assertions`} className="studio-section-title">Response Assertions</h2>
      <p className="text-secondary">Check the current response against your expectations.</p>
      <AssertionTable drafts={responseDrafts} onChange={setResponseDrafts} limit={MAX_PLAYGROUND_ASSERTIONS} disabled={pending !== null}
        body={response?.body ?? (staleResponseRun ? undefined : responseRun?.result?.response?.body)} result={staleResponseRun ? undefined : responseRun?.result} error={staleResponseRun ? undefined : responseRun?.error}
        actions={<>
          <Button variant="primary" disabled={pending !== null || !responseDrafts.length || readOnly || !environmentReady} onClick={runResponse}>
            <Play size={14} />{pending?.action === "assert" ? "Running assertions…" : "Run assertions"}</Button>
          <Button disabled={pending !== null || !responseDrafts.length || readOnly || !workspaceId || !projectId} onClick={() => {
            try { buildRequest(); buildResponseAssertions(responseDrafts); setEditDefinition("assertions"); }
            catch (cause) { setResponseRun({ key: assertionKey, error: (cause as Error).message }); }
          }}>Save as test suite</Button>
        </>} />
      <label className="flex items-center gap-2 text-secondary">
        <input type="checkbox" className="studio-check" checked={applyToSample} disabled={pending !== null}
          onChange={(event) => setApplyToSample(event.target.checked)} />
        Apply to original test case (status must match expected success status)
      </label>
      {pending?.action === "assert" && <Button onClick={() => void execution.current?.cancel()}>Cancel assertions</Button>}
      {staleResponseRun && <p role="status" className="text-warning">Outdated assertion results. Run the response assertions again.</p>}
      {!staleResponseRun && responseRun?.error && <p role="alert" className="wrap-anywhere text-negative"><ExecutionBadge status="ERROR" /> {responseRun.error}</p>}
      {responseRun?.result && <div className="space-y-2">
        <p role="status" className="flex flex-wrap items-center gap-2"><ExecutionBadge status={responseRun.result.status} />
          <span className="font-mono text-xs text-secondary">{responseRun.result.response && `HTTP ${responseRun.result.response.statusCode} · `}{responseRun.result.durationMs.toFixed(1)} ms</span>
        </p>
        {responseRun.result.status === "ERROR" && <p className="wrap-anywhere text-negative">{responseRun.result.error.messages.join(" ")}</p>}
        <ExecutionExport workspaceId={workspaceId} projectId={projectId} id={responseRun.runId} kind="ASSERTION" description="Last response assertion execution" />
        <ContractEvidence workspaceId={workspaceId} projectId={projectId} run={responseRun.runId} />
        {responseRun.result.assertionResults.some((row) => !row.passed) && <AssertionResults results={responseRun.result.assertionResults.filter((row) => !row.passed)} />}
        {responseRun.result.response && <ResultDetails label="Captured response"><CodeViewer json={responseRun.result.response.bodyFormat === "json"} text={responseRun.result.response.bodyFormat === "json" ? JSON.stringify(responseRun.result.response.body, null, 2) : formatBody(responseRun.result.response.body)} className="max-h-56" /><CodeViewer text={responseRun.result.response.headers.map(([name, value]) => `${name}: ${value}`).join("\n") || "No headers"} className="max-h-56" /></ResultDetails>}
      </div>}

    </div>
    <div hidden={assertionsView} className="dp-testing-main">
    <div className="dp-pane-heading dp-tool-heading"><div><h2>Automated tests</h2></div>
      <AssistantAction label="Suggest assertions" prompt="Suggest native response assertions and explain the expected behavior." attachments={() => {
        const context: import("@/ai/assistant-data").AssistantAttachment[] = saved ? [{ kind: "suite", id: saved.id, name: saved.name }] : [];
        if (response) context.push({ kind: "response", value: response });
        try { context.push({ kind: "draft", value: buildRequest() }); } catch { /* The optional draft is incomplete. */ }
        return context;
      }} /></div>
    {workspaceId && projectId && <Tabs label="Test generation mode" group={`${id}-generation-mode`} value={mode}
      items={[["rules", "Rule-based"], ["ai", "AI generation"]]} onChange={(value) => { setMode(value); if (value === "ai") setAiOpened(true); }} />}
    {(aiOpened || aiEntry > 0) && workspaceId && projectId && <div hidden={mode !== "ai"}>
      <AiTesting workspaceId={workspaceId} projectId={projectId} requestId={requestId} requestKey={requestKey} readOnly={readOnly}
        response={response} buildRequest={buildRequest} onImported={onImported} onSuite={(item) => { openSuite(item as SavedItem<SuiteDefinition>); setMode("rules"); }} />
    </div>}
    <div hidden={mode !== "rules"} className="dp-ai-rules">
    {workspaceId && projectId && <AutomationLibrary label="test suite" endpoint="automation/suites" workspaceId={workspaceId} projectId={projectId}
      readOnly={readOnly} blocked={pending !== null} selected={saved} saveReason={!configuredGeneration && !manual.length ? "Generate tests or configure manual cases before saving." : undefined}
      definition={() => ({ local: agent?.local, requestId: saved?.definition.requestId ?? requestId, generation: configuredGeneration, cases: manual, environmentId: environment?.environmentId })}
      onOpen={openSuite} onSaved={(item, mode) => { if (mode === "save") openSuite(item); else setSaved(item); }}
      onClear={() => { setSaved(null); setManual([]); setUsingSaved(false); setGeneration(null); setCaseResults([]); setCaseReports({}); setLastRun(null); setRulesOpen(true); }} />}
    <div className="dp-pane-toolbar dp-test-actions">
      {workspaceId && projectId && !readOnly && <Button disabled={pending !== null} onClick={() => setEditDefinition("suite")}>{saved ? "Edit test suite" : "New test suite"}</Button>}
      <Button aria-expanded={rulesOpen} onClick={() => setRulesOpen(!rulesOpen)}>Generation rules · {fieldSettings.length} fields</Button>
      <Button variant="primary" disabled={pending !== null || statusesMissing || !environmentReady} onClick={() => generate()}><FlaskConical size={15} />{pending?.action === "generate" ? "Generating…" : "Generate Tests"}</Button>
      <Button disabled={pending !== null || statusesMissing || !environmentReady || readOnly} onClick={() => generate(true)}>Generate &amp; Run</Button>
      <Button disabled={!currentTests || pending !== null || readOnly || !environmentReady} onClick={() => run()}><Play size={14} />{pending?.action === "run" && !pending.testId ? "Running suite…" : "Run All Tests"}</Button>
      {pending?.action === "run" && <Button onClick={() => void execution.current?.cancel()}>Cancel tests</Button>}
    </div>
    <div className="dp-workgrid dp-test-grid">
      <section className="dp-workpane" aria-label="Test generation and cases">
        <div hidden={!rulesOpen}><div className="dp-pane-heading"><div><h2 id={`${id}-rules`}><WandSparkles size={15} /> Generation rules</h2><p>Define inputs independently of response assertions.</p></div></div>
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
          <summary className="dp-text-button dp-disclosure"><ChevronRight size={14} />{field || '""'} · {type} · {fieldSettings.some((rule) => rule.field === field) ? "Enabled" : "Off"}</summary>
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

    </div>
    <div className="dp-actions">
      {runNotice && <span role="status">{runNotice}</span>}
      {staleEvidence && caseResults.length > 0 && <span role="status" className="text-warning">Evidence from an earlier request or environment.</span>}
      {readOnly && <span className="text-secondary">An editor role is required to run tests.</span>}
      {generation && !currentTests && <span role="status" className="text-warning">Outdated tests. Generate fresh cases to run them.</span>}
    </div>
    {error?.key === key && <p role="alert" className="rounded-md bg-negative-bg p-2 wrap-anywhere text-negative">{error.message}</p>}
        <div className="dp-pane-toolbar dp-test-case-heading"><h3 ref={generatedHeading} tabIndex={-1}><FlaskConical size={15} /> Test cases <span className="dp-count">{generation?.tests.length ?? 0}</span></h3>
          {generation && <Dropdown label="Filter test cases" value={filter} options={["all", "PASS", "FAIL", "ERROR", "SKIPPED", "CANCELLED", "Not run"].map((value) => ({ value, label: value === "all" ? "All cases" : value }))} onChange={setFilter} />}</div>
    {!currentTests && !pending && !generation && error?.key !== key && <EmptyState compact icon={<FlaskConical size={18} />} title="No generated tests yet">
      Generate tests to review sample requests and their expected statuses before running the suite.
    </EmptyState>}
        {lastRun && <div className="dp-pane-toolbar dp-report-result-tools"><p className="dp-result-notice" role="status">{!currentTests || staleEvidence ? "Outdated · " : ""}Last execution · Total {lastRun.summary.total} · {lastRun.summary.passed} passed · {lastRun.summary.failed} failed · {lastRun.summary.errors} errors
          {Boolean(lastRun.summary.cancelled) && ` · ${lastRun.summary.cancelled} cancelled`} · {lastRun.summary.skipped ?? 0} skipped · {lastRun.summary.durationMs.toFixed(1)} ms</p>
          <ExecutionExport workspaceId={workspaceId} projectId={projectId} id={lastRun.runId} kind={lastRun.single ? "CASE" : "SUITE"} description="Last test execution" />
          {(lastRun.summary.failed > 0 || lastRun.summary.errors > 0) && <AssistantAction label="Analyze failure"
            prompt={`Explain these failed tests and suggest corrections.${staleEvidence ? " The evidence is from an earlier configuration." : ""}`}
            attachments={() => lastRun.runId ? [{ kind: "execution", id: lastRun.runId }] : [{ kind: "failure", value: lastRun }]} />}
        </div>}
        {generation && !visibleCases?.length && <EmptyState compact title="No matching cases" action={<Button onClick={() => setFilter("all")}>Clear filter</Button>} />}
        {generation && !!visibleCases?.length && <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Case</th><th>Type</th><th>Expected</th><th>Actual</th><th>Result</th><th>Actions</th></tr></thead><tbody>
          {visibleCases?.map((test) => { const result = resultById.get(test.id); const expected = test.assertions.find((assertion) => assertion.type === "status")?.expected;
            return <tr key={test.id} data-selected={inspected?.id === test.id}><td><button className="dp-text-button" type="button" aria-pressed={inspected?.id === test.id} onClick={() => inspectCase(test.id)}>{test.name}</button></td>
              <td>{caseType(test)}</td><td><code>{expected ?? "—"}</code></td><td><code>{result?.response?.statusCode ?? "—"}</code></td>
              <td>{result ? <><ExecutionBadge status={result.status} />{(!currentTests || staleEvidence) && <small className="block text-warning">Outdated</small>}</> : currentTests ? "Ready" : "Outdated"}</td><td><div className="dp-actions"><Button variant="quiet" onClick={() => inspectCase(test.id)}>Inspect</Button><Button variant="quiet" disabled={!currentTests || pending !== null || readOnly || !environmentReady} onClick={() => run(test.id)}>Run test</Button></div></td></tr>;
          })}
        </tbody></table></div>}
        </div>
      </section>
      <section className="dp-workpane" aria-label="Test inspector" ref={inspectorPane} tabIndex={-1}>
        <div className="dp-tab-line"><Tabs label="Test inspector" group={id} value={inspector} items={[["request", "Request"], ["response", "Response"], ["assertions", "Assertions"]]} onChange={setInspector} /></div>
        <div className="dp-pane-body" role="tabpanel" id={`${id}-panel-${inspector}`} aria-labelledby={`${id}-tab-${inspector}`}>
          <div>{inspected ? (() => {const test = inspected; const result = resultById.get(test.id);return <>
            <div className="dp-pane-toolbar"><h3>{test.name}</h3>{result && <><ExecutionBadge status={result.status} />
              {(result.status === "FAIL" || result.status === "ERROR") && <AssistantAction label="Analyze with AI"
                prompt="Explain the failed assertions in this test case and suggest a correction." attachments={() => [{ kind: "failure", value: result }]} />}
              <ExecutionExport workspaceId={workspaceId} projectId={projectId} id={caseReports[test.id]?.id} casePosition={caseReports[test.id]?.position} kind="CASE" description={test.name} /></>}</div>
            <ContractEvidence workspaceId={workspaceId} projectId={projectId} run={caseReports[test.id]?.id} position={(caseReports[test.id]?.position ?? 1) - 1} />
            {(result?.status === "FAIL" || result?.status === "ERROR") && <Finding finding={diagnose({
              kind: "CASE", http: result.response?.statusCode ?? null, assertions: result.assertionResults,
              execution: result.response ?? undefined, error: result.status === "ERROR" ? result.error : undefined,
            })} />}
            {!currentTests && <p className="dp-help-line text-warning">Previous generation and execution evidence. Generate fresh cases before running again.</p>}
            <dl className="dp-metadata">
              <div><dt>Case type</dt><dd>{caseType(test)}</dd></div>
              <div><dt>Expected status</dt><dd><code>{test.assertions.find((assertion) => assertion.type === "status")?.expected ?? "—"}</code></dd></div>
              <div><dt>Actual status</dt><dd><code>{result?.response?.statusCode ?? (result ? "No response" : "Run the suite")}</code></dd></div>
            </dl>
            {result?.status === "ERROR" && <p className="text-negative wrap-anywhere" role="alert">Execution error · {result.error.messages.join(" ")}</p>}
            {result && <p className="font-mono text-xs text-secondary">Duration {result.durationMs.toFixed(1)} ms</p>}
            {inspector === "request" && <>
              <p className="wrap-anywhere font-mono text-xs">{test.request.method} {test.request.url}</p>
              <CodeViewer className="max-h-56" text={test.request.payload ? JSON.stringify(test.request.payload, null, 2) : formatBody(test.request.body)} json={!!test.request.payload || typeof test.request.body === "object"} />
              {test.request.headers && <ResultDetails label="Request headers"><CodeViewer text={JSON.stringify(test.request.headers, null, 2)} json className="max-h-56" /></ResultDetails>}
            </>}
            {inspector === "response" && (result?.response ? <>
              <CodeViewer className="max-h-56" text={formatBody(result.response.body)} json={result.response.bodyFormat === "json"} />
              <ResultDetails label="Response headers"><CodeViewer text={result.response.headers.map(([key, value]) => key + ": " + value).join("\n")} className="max-h-56" /></ResultDetails>
            </> : <p>{result ? "No HTTP response was captured." : "Run this case to capture a response."}</p>)}
            {inspector === "assertions" && (result?.assertionResults.length ? <AssertionResults results={result.assertionResults} /> :
              <ul>{test.assertions.map((rule, index) => <li key={index}>{rule.type} · {rule.type === "status" ? rule.expected : "Not run"}</li>)}</ul>)}
            </>;
          })() : <EmptyState compact icon={<FlaskConical size={18} />} title="Select a test case">Generate cases to inspect requests and execution evidence.</EmptyState>}</div>

        </div>
      </section>
    </div>
    </div>
    {confirmRun && <Dialog title="Confirm requests that can change data" close={() => setConfirmRun(undefined)} restoreFocus
      description="These tests may change data. Confirm the target API and environment before running.">
      <div className="dp-dialog-actions"><Button onClick={() => setConfirmRun(undefined)}>Cancel</Button>
        <Button variant="primary" onClick={() => { setConfirmRun(undefined); if (confirmRun.generate) void generate(true, true); else void run(confirmRun.id, true); }}>Run approved tests</Button></div>
    </Dialog>}
    </div>
  </div></div>;
}

