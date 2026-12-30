/**
 * Purpose: Edits ordered API steps and displays chain results using redacted previews from the server.
 */

"use client";

import { historyHeaders, playgroundHeaders } from "@/features/playground/playground-request-client";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import { Fragment, useEffect, useId, useImperativeHandle, useRef, useState, type Ref, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Workflow, GitBranch, Play, Plus, Trash2 } from "lucide-react";
import { isVariableName } from "@/engine/chaining/variableExtractor";
import { variableNames } from "@/engine/chaining/variableResolver";
import type { FormField, HttpRequest, JsonValue, WirePayload } from "@/engine/types/request.types";
import { checkedCookies, checkedPayload } from "@/engine/executor/requestPayload";
import { MAX_WORKFLOW_STEPS, MAX_WORKFLOW_TIMEOUT_MS, type VariableExtraction, type WorkflowConfig, type WorkflowResult, type WorkflowStep } from "@/engine/types/workflow.types";
import { emptyAuth, requestAuth, RequestAuthEditor, type AuthDraft } from "@/features/playground/playground-auth";
import { sandboxWorkflow } from "@/features/playground/playground-workflow-example";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS, MAX_TIMEOUT_MS } from "@/features/playground/playground-config";
import { CodeViewer, parseJson } from "@/features/playground/workspace-code";
import { Button, Dropdown, EmptyState, ExecutionBadge, LoadingState, MethodTag, ResultDetails, Tabs } from "@/features/playground/workspace-controls";
import { AssertionEditor, AssertionResults, assertionDrafts, buildResponseAssertions, type AssertionDraft } from "@/features/playground/workspace-assertions";
import { ActionMenu } from "./action-menu";
import { RequestJsonEditor } from "./request-code-editor";
import { Blank } from "./controls";
import { MAX_PLAYGROUND_ASSERTIONS } from "@/features/playground/playground-test-config";
import { beginExecution } from "@/features/playground/execution-client";
import { useAgent, TargetSelector } from "./local-agents";
import { AutomationLibrary, type SavedItem } from "./automation-library";
import { ExecutionExport } from "./report-export";
import { ContractEvidence } from "./contract-entry";
import { AssistantAction } from "./assistant-entry";
import { VariableReferences } from "./variable-references";
import type { EnvironmentDetails } from "@/features/workspace/environment-data";

type StepDraft = {
  id: string; name: string; method: string; url: string; headers: string; body: string;
  auth: AuthDraft; expected: string; timeout: string; assertions: AssertionDraft[]; extract: VariableExtraction[];
  continueOnFailure?: boolean;
  wireBody?: string;
  uploadBody?: WirePayload;
  cookies?: string;
  maxRedirects?: number;
};

const control = "studio-control mt-1 block w-full";
const workflowViews = [["steps", "Request"], ["assertions", "Assertions"], ["extraction", "Extraction"], ["results", "Run results"]] as const;
const hasExpectedStatus = (value: string) => /^(?:[1-5][0-9]{2})$/.test(value);

export type WorkflowDraftActions = { appendRequest: (request: HttpRequest, name?: string) => void };

function containsFile(payload?: WirePayload) {
  return payload?.kind === "binary" || payload?.kind === "multipart" && payload.parts.some((part) => "file" in part);
}

export function workflowStepDraft(step: WorkflowStep): StepDraft {
  const { request } = step;
  const auth = request.auth;
  const authDraft: AuthDraft = !auth ? { ...emptyAuth } : auth.type === "basic"
    ? { ...emptyAuth, type: auth.type, username: auth.username, value: auth.password } : auth.type === "bearer"
      ? { ...emptyAuth, type: auth.type, value: auth.token } : { ...emptyAuth, ...auth };
  const additional = step.assertions.filter((rule) => rule.type !== "status");
  return {
    id: step.id, name: step.name, method: request.method, url: request.url, auth: authDraft,
    headers: request.headers ? JSON.stringify(request.headers, null, 2) : "",
    body: request.body === undefined ? "" : JSON.stringify(request.body, null, 2),
    ...(request.payload && (containsFile(request.payload) ? { uploadBody: request.payload } : { wireBody: JSON.stringify(request.payload, null, 2) })),
    ...(request.cookies?.length && { cookies: JSON.stringify(request.cookies, null, 2) }),
    expected: String(step.assertions.find((rule) => rule.type === "status")?.expected ?? ""),
    timeout: String(request.timeoutMs ?? ""),
    maxRedirects: request.maxRedirects,
    assertions: assertionDrafts(additional),
    extract: step.extract?.map((rule) => ({ ...rule })) ?? [],
    continueOnFailure: step.continueOnFailure,
  };
}

function jsonInput(text: string, label: string): unknown {
  if (!text.trim()) return undefined;
  try {
    return parseJson(text);
  } catch {
    throw new Error(`${label} must contain valid JSON with finite numbers.`);
  }
}

function buildStep(draft: StepDraft, index: number): WorkflowStep {
  const label = `Step ${index + 1}.`;
  if (!draft.name.trim() || !draft.url.trim()) throw new Error(`${label} Enter a step name and request URL.`);
  if (!hasExpectedStatus(draft.expected)) throw new Error(`${label} Enter an expected HTTP status from 100 to 599.`);
  const timeoutMs = draft.timeout === "" ? undefined : Number(draft.timeout);
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS)) {
    throw new Error(`${label} Enter a whole request timeout between 1 and ${MAX_TIMEOUT_MS} ms.`);
  }
  const headers = jsonInput(draft.headers, `${label} Headers`);
  if (headers !== undefined && (headers === null || typeof headers !== "object" || Array.isArray(headers) || Object.values(headers).some((value) => typeof value !== "string"))) {
    throw new Error(`${label} Headers must be a JSON object with string values.`);
  }
  let payload: WirePayload | undefined;
  let cookies: FormField[] | undefined;
  try {
    payload = checkedPayload(draft.uploadBody ?? jsonInput(draft.wireBody ?? "", "Body payload"));
    cookies = checkedCookies(jsonInput(draft.cookies ?? "", "Cookies"), false);
  } catch (error) { throw new Error(`${label} ${error instanceof Error ? error.message : "Invalid body payload or cookies."}`); }
  const body = payload ? undefined : jsonInput(draft.body, `${label} Body`);
  if ((draft.method === "GET" || draft.method === "HEAD") && (body !== undefined || payload)) throw new Error(`${label} GET and HEAD cannot include a request body.`);
  const names = new Set<string>();
  for (const rule of draft.extract) {
    if (!isVariableName(rule.name) || !/^(?:body(?:\..+)?|headers\..+)$/.test(rule.path) || names.has(rule.name)) throw new Error(`${label} Extraction needs unique, valid variable names and response paths.`);
    names.add(rule.name);
  }
  let additional;
  try { additional = buildResponseAssertions(draft.assertions); }
  catch (error) { throw new Error(`${label} ${error instanceof Error ? error.message : "Check the response assertions."}`); }
  return { id: draft.id, name: draft.name, request: { url: draft.url, method: draft.method, auth: requestAuth(draft.auth), timeoutMs,
    ...(draft.maxRedirects && { maxRedirects: draft.maxRedirects }),
    headers: headers as Record<string, string> | undefined, body: body as JsonValue | undefined, ...(payload && { payload }), ...(cookies?.length && { cookies }) },
    assertions: [{ type: "status", expected: Number(draft.expected) }, ...additional], extract: draft.extract, continueOnFailure: draft.continueOnFailure,
  };
}

function StepEditor({ step, running, onEdit, view }: {
  step: StepDraft; running: boolean;
  onEdit: (next: StepDraft) => void; view: string;
}) {
  const change = (next: Partial<StepDraft>) => { if (!running) onEdit({ ...step, ...next }); };
  const referencedValues = [step.url, step.headers, step.body, step.wireBody ?? "", step.cookies ?? "", step.auth.name, step.auth.username, step.auth.value];
  const dependencies = [...new Set(referencedValues.flatMap(variableNames))];
  function changeExtraction(index: number, update: Partial<VariableExtraction>) {
    change({ extract: step.extract.map((rule, i) => i === index ? { ...rule, ...update } : rule) });
  }

  return <div className="dp-pane-body" aria-label="Selected step editor">
    {view === "steps" && <>    <div className="dp-config-grid">
      <label className="dp-field">Step name<input className={control} value={step.name} onChange={(event) => change({ name: event.target.value })} /></label>
      <div className="dp-field"><span>Method</span><Dropdown label="HTTP method" value={step.method} options={HTTP_METHODS.map((value) => ({value, label: value, content: <MethodTag method={value} />}))} disabled={running} onChange={(method) => change({ method })} /></div>
      <label className="dp-field dp-span-all">Request URL and query<input className={`${control} font-mono`} spellCheck={false} value={step.url} onChange={(event) => change({ url: event.target.value })} /></label>
      <label className="dp-field">Expected status<input required className={`${control} font-mono`} type="number" min="100" max="599" value={step.expected} placeholder="Required" onChange={(event) => change({ expected: event.target.value })} /></label>
      <label className="dp-field">Request timeout (ms)<input className={`${control} font-mono`} type="number" min="1" max={MAX_TIMEOUT_MS}
        value={step.timeout} placeholder={String(DEFAULT_TIMEOUT_MS)} onChange={(event) => change({ timeout: event.target.value })} /></label>
    </div>
    {dependencies.length > 0 && <p className="text-xs text-secondary">Uses variables {dependencies.map((name) => <code key={name} className="mr-1 inline-block rounded bg-active px-1 text-accent-ink">{name}</code>)}</p>}
    {step.uploadBody ? <div className="dp-pane-toolbar"><span>File payload copied from the request. Run in memory or remove the file payload before saving.</span>
      <Button disabled={running} onClick={() => change({ uploadBody: undefined })}>Remove file payload</Button></div>
      : step.wireBody !== undefined ? <RequestJsonEditor className="dp-workflow-json" label="Advanced body payload" compact disabled={running}
        value={step.wireBody} onChange={(wireBody) => change({ wireBody })} />
      : <RequestJsonEditor className="dp-workflow-json" label="JSON request body" compact disabled={running} value={step.body} onChange={(body) => change({ body })} />}
    <details className="min-w-0 rounded-md border border-line p-2">
      <summary className="cursor-pointer font-medium">Request cookies</summary>
      <p className="dp-help-line">Use a list of key and value pairs. Use environment references for cookie values you plan to save.</p>
      <RequestJsonEditor className="dp-workflow-json" label="Workflow cookies" compact disabled={running} value={step.cookies ?? ""} onChange={(cookies) => change({ cookies })} />
    </details>
    <details className="min-w-0 rounded-md border border-line p-2.5">
      <summary className="cursor-pointer font-medium">Request headers (JSON){step.headers.trim() ? " · configured" : ""}</summary>
      <RequestJsonEditor className="dp-workflow-json mt-2" label="Headers (JSON object)" compact disabled={running} value={step.headers} onChange={(headers) => change({ headers })} />
    </details>
    <details className="min-w-0 rounded-md border border-line p-2.5">
      <summary className="cursor-pointer font-medium">Auth · {step.auth.type === "none" ? "No Auth" : step.auth.type}</summary>
      <div className="mt-2"><RequestAuthEditor draft={step.auth} onChange={(auth) => change({ auth })} /></div>
    </details>
</>}
    {view === "assertions" && <AssertionEditor drafts={step.assertions} onChange={(assertions) => change({ assertions })} limit={MAX_PLAYGROUND_ASSERTIONS - 1} disabled={running} stepStatus />}
    {view === "extraction" && <>    <fieldset className="grid min-w-0 gap-2 rounded-md border border-line p-2.5">
      <legend className="px-1 font-medium">Extract variables</legend>
      {step.extract.map((rule, i) => <div key={i} className="grid min-w-0 items-end gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto_auto]">
        <label className="min-w-0">Variable name<input className={`${control} font-mono`} value={rule.name} onChange={(event) => changeExtraction(i, { name: event.target.value })} /></label>
        <label className="min-w-0">Response path<input className={`${control} font-mono`} placeholder="body.products.0.id or headers.location" value={rule.path} onChange={(event) => changeExtraction(i, { path: event.target.value })} /></label>
        <label className="flex items-center gap-2 pb-2"><input type="checkbox" className="studio-check" checked={Boolean(rule.sensitive)} onChange={(event) => changeExtraction(i, { sensitive: event.target.checked })} />Sensitive</label>
        <Button title="Remove variable" aria-label={`Remove variable ${i + 1}`} className="justify-self-start" onClick={() => change({ extract: step.extract.filter((_, index) => index !== i) })}><Trash2 size={14} aria-hidden="true" /></Button>
      </div>)}
      <Button className="justify-self-start" disabled={step.extract.length >= 10} onClick={() => change({ extract: [...step.extract, { name: "", path: "" }] })}><Plus size={14} aria-hidden="true" />Add variable</Button>
    </fieldset>
</>}
  </div>;
}

export function PlaygroundWorkflow({ ref, workspaceId, projectId, readOnly = false, environment, environmentDetails, scopeKey, onAccessError,
  environmentPending = false, savedRequests = [], addSaved, environmentControls, sandboxAvailable = true, executionAvailable = true }: {
  ref?: Ref<WorkflowDraftActions>; workspaceId?: string; projectId?: string; readOnly?: boolean; environment?: EnvironmentScope; scopeKey?: string;
  onAccessError?: (status: number) => void; environmentPending?: boolean;
  savedRequests?: { value: string; label: string }[]; addSaved?: (id: string) => Promise<void>;
  environmentControls?: ReactNode;
  environmentDetails?: EnvironmentDetails;
  sandboxAvailable?: boolean; executionAvailable?: boolean;
}) {
  const group = useId();
  const [add, setAdd] = useState(false);
  const [source, setSource] = useState("");
  const [adding, setAdding] = useState(false);
  const addInFlight = useRef(false);
  const [addError, setAddError] = useState("");
  const inFlight = useRef(false);
  const agent = useAgent();
  const execution = useRef<ReturnType<typeof beginExecution>>(null);
  useEffect(() => () => execution.current?.abort(), []);
  const [saved, setSaved] = useState<SavedItem<WorkflowConfig> | null>(null);
  const [edited, setEdited] = useState(false);
  const [runNotice, setRunNotice] = useState("");
  const [steps, setSteps] = useState<StepDraft[]>([]);
  const stepsRef = useRef<StepDraft[]>([]);
  const [selectedId, selectStep] = useState("");
  const [timeout, setTimeoutValue] = useState("30000");
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<{ scopeKey?: string; result?: WorkflowResult; error?: string; runId?: string; projectId?: string; name?: string } | null>(null);
  const result = outcome?.result;
  const stale = Boolean(outcome?.result && outcome.scopeKey !== scopeKey);
  const error = outcome?.scopeKey === scopeKey ? outcome?.error : undefined;
  const [view, setView] = useState<(typeof workflowViews)[number][0]>("steps");
  const nextId = useRef(1);
  const selectedIndex = steps.findIndex((step) => step.id === selectedId);
  const selected = steps[selectedIndex];

  function edit(next: StepDraft[]) {
    stepsRef.current = next;
    setSteps(next);
    setOutcome(null);
    setEdited(true);
  }

  function appendRequest(request: HttpRequest, name = `Step ${stepsRef.current.length + 1}`) {
    const steps = stepsRef.current;
    if (inFlight.current || readOnly) throw new Error("Wait for the current chain run to finish before adding a step.");
    if (steps.length >= MAX_WORKFLOW_STEPS) throw new Error(`This chain already has ${MAX_WORKFLOW_STEPS} steps. Remove one before adding another.`);
    const id = `step-${nextId.current++}`;
    // The draft conversion copies credentials and serializes the body and headers into editable text.
    edit([...steps, workflowStepDraft({ id, name, request, assertions: [] })]);
    selectStep(id);
    setView("steps");
  }
  useImperativeHandle(ref, () => ({ appendRequest }));

  async function run() {
    if (inFlight.current || addInFlight.current || readOnly || environmentPending || !validTimeout || needsExpectedStatus || !stepsRef.current.length) return;
    inFlight.current = true;
    setOutcome(null);
    setRunNotice("");
    setRunning(true);
    const tracked = beginExecution(workspaceId, agent?.headers);
    execution.current = tracked;
    try {
      const config: WorkflowConfig = { steps: stepsRef.current.map(buildStep), timeoutMs: Number(timeout) };
      const reply = await fetch("/api/playground/workflows/run", {
        method: "POST", headers: { ...playgroundHeaders(workspaceId, environment), ...tracked.headers, ...historyHeaders(projectId) }, signal: tracked.signal,
        body: JSON.stringify(saved && !edited ? { saved: { id: saved.id, revision: saved.revision, projectId } } : config),
      });
      if (reply.status === 401 || reply.status === 403) onAccessError?.(reply.status);
      const data = await reply.json();
      if (!reply.ok) throw new Error(data.message ?? "Could not run the chain.");
      setOutcome({ scopeKey, result: data as WorkflowResult, runId: data.runId, projectId, name: saved && !edited ? saved.name : undefined });
      setRunNotice(data.historyError ?? (data.runId ? "Run saved to history." : ""));
      setView("results");
    } catch (problem) {
      const message = tracked.signal.aborted ? "Execution cancelled." : problem instanceof Error ? problem.message : "Could not run the chain.";
      setOutcome({ scopeKey, error: message });
      const stepIndex = /^Step (\d+)\./.exec(message)?.[1];
      if (stepIndex) {
        const step = stepsRef.current[Number(stepIndex) - 1];
        if (step) selectStep(step.id);
      }
      setView(/\bAssertion\b/i.test(message) ? "assertions" : /\bExtraction\b/i.test(message) ? "extraction" : "steps");
    } finally {
      inFlight.current = false;
      execution.current = null;
      setRunning(false);
    }
  }

  const missingStatusStep = steps.find((step) => !hasExpectedStatus(step.expected));
  const needsExpectedStatus = Boolean(missingStatusStep);
  const validTimeout = Number.isInteger(Number(timeout)) && Number(timeout) >= 1 && Number(timeout) <= MAX_WORKFLOW_TIMEOUT_MS;
  function loadExample() {
    if (readOnly || inFlight.current || addInFlight.current || (steps.length && !window.confirm("Replace the current chain with the sandbox example?"))) return;
    const example = sandboxWorkflow.steps.map(workflowStepDraft);
    edit(example);
    selectStep(example[0]?.id ?? "");
    setTimeoutValue(String(sandboxWorkflow.timeoutMs));
    setView("steps");
  }

  return <div className="dp-page dp-workpage">
    <div className="dp-page-heading"><div className="dp-page-title"><span className="dp-page-icon"><GitBranch size={20} /></span><div><h1 id={`${group}-heading`}>Chained testing</h1><p>Configure sequential requests and inspect variable handoffs.</p></div></div>
      <div className="dp-actions"><Button disabled={!running} onClick={() => void execution.current?.cancel()}>Cancel</Button>
        <Button variant="primary" disabled={running || adding || !steps.length || needsExpectedStatus || !validTimeout || readOnly || environmentPending || !executionAvailable}
          title={!executionAvailable ? "API execution is unavailable for this workspace." : undefined} onClick={run}><Play size={14} />{running ? "Running chain…" : "Run chain"}</Button></div></div>
    <div className="dp-pane-toolbar dp-workflow-toolbar"><TargetSelector busy={running} url={steps[0]?.url} />{environmentControls}{sandboxAvailable && <Button disabled={running || adding || readOnly} onClick={loadExample}>Load Sandbox Example</Button>}
      {(saved || steps.length > 0 || result) && <AssistantAction label="Analyze workflow" prompt="Explain this workflow, its variable dependencies and any observed step failures."
        attachments={() => [
          ...(saved && !edited ? [{ kind: "workflow" as const, id: saved.id, name: saved.name }] : [{ kind: "workflow-draft" as const, value: { steps: stepsRef.current.map(({ name, url, method, extract }) => ({ name, request: { url, method }, extract })) } }]),
          ...(result ? [{ kind: "workflow-evidence" as const, value: result }] : []),
        ]} />}
      <label className="dp-field">Total timeout (ms)<input className="studio-control" type="number" min="1" max={MAX_WORKFLOW_TIMEOUT_MS} disabled={running || adding || readOnly} value={timeout} onChange={(event) => {setTimeoutValue(event.target.value);setOutcome(null);setEdited(true);}} /></label>
      {selected && <label className="dp-check"><input type="checkbox" checked={Boolean(selected.continueOnFailure)} disabled={running || adding || readOnly}
        onChange={(event) => edit(steps.map((step) => step.id === selected.id ? { ...step, continueOnFailure: event.target.checked } : step))} />Continue on failure for this step</label>}</div>
    {workspaceId && projectId && <AutomationLibrary label="workflow" endpoint="automation/workflows" workspaceId={workspaceId} projectId={projectId}
      selected={saved} blocked={running || adding} readOnly={readOnly}
      saveReason={!steps.length || needsExpectedStatus || !validTimeout ? "Configure requests, expected statuses and a valid timeout before saving." : undefined}
      definition={() => ({ steps: stepsRef.current.map(buildStep), timeoutMs: Number(timeout) })}
      onOpen={(item) => {
        const opened = item.definition.steps.map(workflowStepDraft);
        edit(opened); setTimeoutValue(String(item.definition.timeoutMs)); selectStep(opened[0]?.id ?? ""); setView("steps");
        nextId.current = opened.length + 1; setSaved(item); setEdited(false);
      }} onSaved={(item, mode) => { setSaved(item); if (mode === "save") setEdited(false); }}
      onClear={() => { setSaved(null); setRunNotice(""); }} />}
    {running && <LoadingState>Running steps in order…</LoadingState>}
    {environmentPending && <p className="dp-help-line text-warning">Wait for the selected environment to load.</p>}
    {needsExpectedStatus && <p className="dp-help-line text-warning">Enter an expected HTTP status for every step. <Button variant="quiet" onClick={() => { if (missingStatusStep) selectStep(missingStatusStep.id); setView("steps"); }}>Review step</Button></p>}
    {!validTimeout && <p className="dp-help-line text-warning">Enter a total timeout from 1 to {MAX_WORKFLOW_TIMEOUT_MS} ms.</p>}
    {stale && <p className="dp-result-notice text-warning" role="status">Outdated chain results. Run the chain with the current environment.</p>}
    {error && <p className="dp-form-message text-negative" role="alert">{error}</p>}
    {runNotice && <p className="dp-help-line" role="status">{runNotice}</p>}
    {result && <p className="dp-result-notice" role="status"><ExecutionBadge status={result.status} /> {result.summary.passed} passed · {result.summary.failed} failed · {result.summary.errors} errors · {result.summary.skipped} skipped · {result.durationMs.toFixed(1)} ms</p>}
    <div className="dp-workgrid dp-builder">
      <aside className="dp-worknav" aria-label="Workflow steps"><div className="dp-pane-heading"><div><h2>Workflow steps</h2><p>{steps.length}/{MAX_WORKFLOW_STEPS} sequential steps</p></div><Button variant="quiet" aria-label="Add step" disabled={running || adding || readOnly || steps.length >= MAX_WORKFLOW_STEPS} onClick={() => setAdd(!add)}><Plus size={16} /></Button></div>
        {add && <div className="dp-local-form"><Dropdown label="Request for new step" value={source} options={[{ value: "", label: "Blank step" }, ...savedRequests]} disabled={adding || running || readOnly} onChange={setSource} />
          <Button disabled={adding || running || readOnly || steps.length >= MAX_WORKFLOW_STEPS} onClick={async () => {
            if (addInFlight.current || inFlight.current || readOnly) return;
            addInFlight.current = true; setAddError(""); setAdding(true);
            try { if (source && addSaved) await addSaved(source); else appendRequest({ method: "GET", url: "" }); setAdd(false); setSource(""); }
            catch (error) { setAddError(error instanceof Error ? error.message : "Could not load request."); }
            finally { addInFlight.current = false; setAdding(false); }
          }}>{adding ? "Loading…" : "Add to workflow"}</Button>{addError && <p role="alert" className="text-negative">{addError}</p>}</div>}
        <ol className="dp-step-list">{steps.map((entry,index) => <li key={entry.id}><span className="dp-step-number">{index+1}</span><button type="button" aria-pressed={entry.id === selectedId} onClick={() => selectStep(entry.id)}><span><MethodTag method={entry.method} /><strong>{entry.name}</strong></span><small>{entry.url || "Configure a URL"}{result?.steps[index] && <ExecutionBadge status={result.steps[index].status} />}</small></button></li>)}</ol>
        {!steps.length && <Blank icon={<Workflow size={18} />} title="No workflow steps" action={<Button disabled={readOnly} onClick={() => setAdd(true)}>Add a step</Button>}>Start with a saved request or configure a blank step.</Blank>}
      </aside>
      <section className="dp-workpane" aria-label="Workflow inspector">{selected ? <>
        <div className="dp-pane-heading"><div><h2>{selected.name}</h2><p>Step {selectedIndex+1} of {steps.length}</p></div><div className="dp-actions">
          {([-1,1] as const).map((offset) => <Button key={offset} aria-label={offset < 0 ? "Move step earlier" : "Move step later"} disabled={running || adding || readOnly || selectedIndex+offset < 0 || selectedIndex+offset >= steps.length} onClick={() => {const next=[...steps];[next[selectedIndex],next[selectedIndex+offset]]=[next[selectedIndex+offset],next[selectedIndex]];edit(next);}}>{offset < 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />}</Button>)}
          <ActionMenu label="Step options" actions={[{label:"Remove step",danger:true,disabled:running || adding || readOnly,run:() => {const next=steps.filter((step) => step.id !== selectedId);edit(next);selectStep((next[selectedIndex] ?? next[selectedIndex-1])?.id ?? "");}}]} />
        </div></div>
        <div className="dp-tab-line"><Tabs group={group} label="Step configuration" value={view} items={workflowViews} onChange={setView} /></div>
        <details className="min-w-0 px-3 py-2"><summary className="cursor-pointer text-xs text-secondary">Step variables</summary>
          <VariableReferences environment={environmentDetails} templates={[selected.url, selected.headers, selected.body, selected.wireBody ?? "", selected.cookies ?? "", selected.auth.username, selected.auth.value]}
            runtime={steps.slice(0, selectedIndex).flatMap((step, index) => step.extract.map((rule) => ({
              name: rule.name, sensitive: rule.sensitive || Boolean(result?.steps[index]?.variables.find(({ name, sensitive }) => name === rule.name && sensitive)),
              available: !stale && Boolean(result?.steps[index]?.variables.some(({ name }) => name === rule.name)),
            })))} />
        </details>
        <fieldset role="tabpanel" id={`${group}-panel-${view === "results" ? "steps" : view}`} aria-labelledby={`${group}-tab-${view === "results" ? "steps" : view}`} disabled={running || adding || readOnly} hidden={view === "results"}><StepEditor key={selected.id} step={selected} running={running || adding || readOnly} view={view} onEdit={(next) => edit(stepsRef.current.map((step) => step.id === selectedId ? next : step))} /></fieldset>
        <div className="dp-pane-body" role="tabpanel" id={`${group}-panel-results`} aria-labelledby={`${group}-tab-results`} hidden={view !== "results"}>
      {result ? <div className="min-w-0 space-y-2 p-3">
      <div className="dp-pane-toolbar dp-report-result-tools"><h2 className="text-[15px] font-semibold">Chain results</h2>
        <ExecutionExport workspaceId={workspaceId} projectId={outcome?.projectId} id={outcome?.runId} kind="WORKFLOW" description={outcome?.name ?? "Last chain execution"} /></div>
        <ContractEvidence workspaceId={workspaceId} projectId={outcome?.projectId} run={outcome?.runId} />
      <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-panel px-3 py-2">
        <ExecutionBadge status={result.status} />
        <span>{result.summary.total} steps</span><span className="text-positive">{result.summary.passed} passed</span><span className="text-negative">{result.summary.failed} failed</span>
        <span className="text-warning">{result.summary.errors} errors</span><span>{result.summary.skipped} skipped</span><span className="font-mono text-xs text-secondary">{result.durationMs.toFixed(1)} ms</span>
      </p>
      <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Step</th><th>Expected</th><th>Actual</th><th>Duration</th><th>Result</th></tr></thead><tbody>
        {result.steps.map((step, index) => <Fragment key={steps[index]?.id ?? index}><tr data-selected={steps[index]?.id === selectedId}>
          <td><button className="dp-text-button" type="button" onClick={() => selectStep(steps[index]?.id ?? "")}>{index + 1}. {step.name}</button></td>
          <td>{steps[index]?.expected || "—"}</td><td>{step.response?.statusCode ?? "—"}</td><td>{step.durationMs.toFixed(1)} ms</td><td><ExecutionBadge status={step.status} /></td>
          </tr><tr><td colSpan={5}>
          {step.message && <p className="mt-1 wrap-anywhere text-negative">{step.message}</p>}
          {step.status === "SKIPPED" && !step.message && <p className="mt-1 text-secondary">{result.status === "CANCELLED" ? "Cancelled before this step started." : "An earlier step stopped the chain."}</p>}
          {step.variables.length > 0 && <dl className="mt-2 flex min-w-0 flex-wrap gap-2 font-mono text-xs">
            {step.variables.map((variable) => <div key={variable.name} className="min-w-0 rounded bg-hover px-1.5 py-1 wrap-anywhere">
              <dt className="inline font-semibold">{variable.name}</dt><dd className="inline"> = {JSON.stringify(variable.value)}</dd>
            </div>)}
          </dl>}
          {(step.request || step.response || step.assertions.length > 0) && <ResultDetails label="Inspect step result">
            {step.assertions.length > 0 && <div className="my-2"><AssertionResults results={step.assertions} /></div>}
            <div className="grid min-w-0 gap-3 lg:grid-cols-2">
              {step.request && <div className="min-w-0"><h4 className="mb-1 text-xs font-medium">Resolved request</h4><CodeViewer text={JSON.stringify(step.request, null, 2)} json className="max-h-56" /></div>}
              {step.response && <div className="min-w-0"><h4 className="mb-1 text-xs font-medium">Captured response</h4><CodeViewer text={JSON.stringify(step.response, null, 2)} json className="max-h-56" /></div>}
            </div>
          </ResultDetails>}
        </td></tr></Fragment>)}
      </tbody></table></div>
      </div> : <EmptyState title={running ? "Chain in progress" : "No chain results yet"}>
        {running ? "Step results will appear when the chain finishes." : "Run your chain to see the status, assertions and extracted values for each step."}
      </EmptyState>}

        </div>
      </> : <Blank icon={<Workflow size={18} />} title="Select a workflow step">Add a request to open its configuration inspector.</Blank>}</section>
    </div>
  </div>;
}

