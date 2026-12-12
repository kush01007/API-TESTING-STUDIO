/**
 * Purpose: Edits ordered API steps and displays chain results using redacted previews from the server.
 */

"use client";

import { playgroundHeaders } from "./playground-request-client";
import type { EnvironmentScope } from "@/features/workspace/environment-data";
import { useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { ArrowDown, ArrowUp, GitBranch, Play, Plus, Trash2 } from "lucide-react";
import { variableNames } from "@/engine/chaining/variableResolver";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import { MAX_WORKFLOW_STEPS, MAX_WORKFLOW_TIMEOUT_MS, type VariableExtraction, type WorkflowConfig, type WorkflowResult, type WorkflowStep } from "@/engine/types/workflow.types";
import { emptyAuth, requestAuth, RequestAuthEditor, type AuthDraft } from "./playground-auth";
import { sandboxWorkflow } from "./playground-workflow-example";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS } from "./playground-config";
import { CodeViewer, JsonEditor, parseJson } from "./workspace-code";
import { Button, EmptyState, ExecutionBadge, LoadingState, MethodSelect, MethodTag, ResultDetails, StatusBadge, Tabs, TabPanel } from "./workspace-controls";
import { AssertionEditor, AssertionResults, assertionDrafts, buildResponseAssertions, type AssertionDraft } from "./workspace-assertions";
import { MAX_PLAYGROUND_ASSERTIONS } from "./playground-test-config";

type StepDraft = {
  id: string; name: string; method: string; url: string; headers: string; body: string;
  auth: AuthDraft; expected: string; timeout: string; assertions: AssertionDraft[]; extract: VariableExtraction[];
};

const control = "studio-control mt-1 block w-full";
const workflowViews = [["steps", "Steps"], ["results", "Results"]] as const;
const hasExpectedStatus = (value: string) => /^(?:[1-5][0-9]{2})$/.test(value);

export type WorkflowDraftActions = { appendRequest: (request: HttpRequest, name?: string) => void };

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
    expected: String(step.assertions.find((rule) => rule.type === "status")?.expected ?? ""),
    timeout: String(request.timeoutMs ?? ""),
    assertions: assertionDrafts(additional),
    extract: step.extract?.map((rule) => ({ ...rule })) ?? [],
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
  if (!hasExpectedStatus(draft.expected)) throw new Error(`${label} Enter an expected HTTP status from 100 to 599.`);
  const timeoutMs = draft.timeout === "" ? undefined : Number(draft.timeout);
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS)) {
    throw new Error(`${label} Enter a whole request timeout between 1 and ${MAX_TIMEOUT_MS} ms.`);
  }
  const headers = jsonInput(draft.headers, `${label} Headers`);
  const body = jsonInput(draft.body, `${label} Body`);
  let additional;
  try { additional = buildResponseAssertions(draft.assertions); }
  catch (error) { throw new Error(`${label} ${error instanceof Error ? error.message : "Check the response assertions."}`); }
  return { id: draft.id, name: draft.name, request: { url: draft.url, method: draft.method, auth: requestAuth(draft.auth), timeoutMs,
    headers: headers as Record<string, string> | undefined, body: body as JsonValue | undefined },
    assertions: [{ type: "status", expected: Number(draft.expected) }, ...additional], extract: draft.extract,
  };
}

function StepEditor({ step, index, length, running, onEdit, onMove, onRemove }: {
  step: StepDraft; index: number; length: number; running: boolean;
  onEdit: (next: StepDraft) => void; onMove: (offset: number) => void; onRemove: () => void;
}) {
  const change = (next: Partial<StepDraft>) => onEdit({ ...step, ...next });
  const referencedValues = [step.url, step.headers, step.body, step.auth.name, step.auth.username, step.auth.value];
  const dependencies = [...new Set(referencedValues.flatMap(variableNames))];
  function changeExtraction(index: number, update: Partial<VariableExtraction>) {
    change({ extract: step.extract.map((rule, i) => i === index ? { ...rule, ...update } : rule) });
  }

  return <div className="min-w-0 space-y-3 p-3" aria-label="Selected step editor">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
      <h2 className="min-w-0 text-[15px] font-semibold wrap-anywhere">Step {index + 1} · {step.name || "Untitled"}</h2>
      <div className="flex flex-wrap gap-1.5">
        <Button title="Move step up" aria-label={`Move step ${index + 1} up`} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={14} aria-hidden="true" /></Button>
        <Button title="Move step down" aria-label={`Move step ${index + 1} down`} disabled={index === length - 1} onClick={() => onMove(1)}><ArrowDown size={14} aria-hidden="true" /></Button>
        <Button title="Remove step" aria-label={`Remove step ${index + 1}`} onClick={onRemove}><Trash2 size={14} aria-hidden="true" /></Button>
      </div>
    </div>
    <div className="grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_8rem_8rem_9rem]">
      <label className="min-w-0">Name<input className={control} value={step.name} onChange={(event) => change({ name: event.target.value })} /></label>
      <div className="grid min-w-0 gap-1"><span>Method</span><MethodSelect value={step.method} onChange={(method) => change({ method })} /></div>
      <label className="min-w-0">Expected HTTP<input required className={`${control} font-mono`} type="number" min="100" max="599" value={step.expected} placeholder="Required" onChange={(event) => change({ expected: event.target.value })} /></label>
      <label className="min-w-0">Request timeout (ms)<input className={`${control} font-mono`} type="number" min="1" max={MAX_TIMEOUT_MS}
        value={step.timeout} placeholder={String(DEFAULT_TIMEOUT_MS)} onChange={(event) => change({ timeout: event.target.value })} /></label>
    </div>
    <label className="block min-w-0">URL and query<input className={`${control} font-mono`} spellCheck={false} value={step.url} onChange={(event) => change({ url: event.target.value })} /></label>
    {dependencies.length > 0 && <p className="text-xs text-secondary">Uses variables {dependencies.map((name) => <code key={name} className="mr-1 inline-block rounded bg-active px-1 text-accent-ink">{name}</code>)}</p>}
    <div className="grid min-w-0 gap-2 xl:grid-cols-2">
      <JsonEditor label="Headers (JSON object)" compact disabled={running} value={step.headers} onChange={(headers) => change({ headers })} />
      <JsonEditor label="JSON body" compact disabled={running} value={step.body} onChange={(body) => change({ body })} />
    </div>
    <details className="min-w-0 rounded-md border border-line p-2.5">
      <summary className="cursor-pointer font-medium">Auth · {step.auth.type === "none" ? "No Auth" : step.auth.type}</summary>
      <div className="mt-2"><RequestAuthEditor draft={step.auth} onChange={(auth) => change({ auth })} /></div>
    </details>
    <details className="min-w-0 rounded-md border border-line p-2.5">
      <summary className="cursor-pointer font-medium">Additional response assertions{step.assertions.length > 0 && ` (${step.assertions.length})`}</summary>
      <div className="mt-2">
        <AssertionEditor drafts={step.assertions} onChange={(assertions) => change({ assertions })} limit={MAX_PLAYGROUND_ASSERTIONS - 1} disabled={running} stepStatus />
      </div>
    </details>
    <fieldset className="grid min-w-0 gap-2 rounded-md border border-line p-2.5">
      <legend className="px-1 font-medium">Extract variables</legend>
      {step.extract.map((rule, i) => <div key={i} className="grid min-w-0 items-end gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto_auto]">
        <label className="min-w-0">Variable name<input className={`${control} font-mono`} value={rule.name} onChange={(event) => changeExtraction(i, { name: event.target.value })} /></label>
        <label className="min-w-0">Response path<input className={`${control} font-mono`} placeholder="body.products.0.id or headers.location" value={rule.path} onChange={(event) => changeExtraction(i, { path: event.target.value })} /></label>
        <label className="flex items-center gap-2 pb-2"><input type="checkbox" className="studio-check" checked={Boolean(rule.sensitive)} onChange={(event) => changeExtraction(i, { sensitive: event.target.checked })} />Sensitive</label>
        <Button title="Remove variable" aria-label={`Remove variable ${i + 1}`} className="justify-self-start" onClick={() => change({ extract: step.extract.filter((_, index) => index !== i) })}><Trash2 size={14} aria-hidden="true" /></Button>
      </div>)}
      <Button className="justify-self-start" disabled={step.extract.length >= 10} onClick={() => change({ extract: [...step.extract, { name: "", path: "" }] })}><Plus size={14} aria-hidden="true" />Add variable</Button>
    </fieldset>
  </div>;
}

export function PlaygroundWorkflow({ ref, workspaceId, readOnly = false, environment, scopeKey, onAccessError, environmentPending = false }: {
  ref?: Ref<WorkflowDraftActions>; workspaceId?: string; readOnly?: boolean; environment?: EnvironmentScope; scopeKey?: string;
  onAccessError?: (status: number) => void; environmentPending?: boolean;
}) {
  const group = useId();
  const inFlight = useRef(false);
  const [steps, setSteps] = useState<StepDraft[]>([]);
  const [selectedId, selectStep] = useState("");
  const [timeout, setTimeoutValue] = useState("30000");
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<{ scopeKey?: string; result?: WorkflowResult; error?: string } | null>(null);
  const result = outcome?.result;
  const stale = Boolean(outcome?.result && outcome.scopeKey !== scopeKey);
  const error = outcome?.scopeKey === scopeKey ? outcome?.error : undefined;
  const [view, setView] = useState<(typeof workflowViews)[number][0]>("steps");
  const nextId = useRef(1);
  const selectedIndex = steps.findIndex((step) => step.id === selectedId);
  const selected = steps[selectedIndex];

  function edit(next: StepDraft[]) {
    setSteps(next);
    setOutcome(null);
  }

  function appendRequest(request: HttpRequest, name = `Step ${steps.length + 1}`) {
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
    if (inFlight.current || readOnly || environmentPending) return;
    inFlight.current = true;
    setOutcome(null);
    setRunning(true);
    try {
      const config: WorkflowConfig = { steps: steps.map(buildStep), timeoutMs: Number(timeout) };
      const reply = await fetch("/api/playground/workflows/run", {
        method: "POST", headers: playgroundHeaders(workspaceId, environment), body: JSON.stringify(config),
      });
      if (reply.status === 401 || reply.status === 403) onAccessError?.(reply.status);
      const data = await reply.json();
      if (!reply.ok) throw new Error(data.message ?? "Could not run the chain.");
      setOutcome({ scopeKey, result: data as WorkflowResult });
      setView("results");
    } catch (problem) {
      setOutcome({ scopeKey, error: problem instanceof Error ? problem.message : "Could not run the chain." });
      setView("steps");
    } finally {
      inFlight.current = false;
      setRunning(false);
    }
  }

  const needsExpectedStatus = steps.some((step) => !hasExpectedStatus(step.expected));
  function loadExample() {
    if (readOnly || inFlight.current || (steps.length && !window.confirm("Replace the current chain with the sandbox example?"))) return;
    const example = sandboxWorkflow.steps.map(workflowStepDraft);
    edit(example);
    selectStep(example[0]?.id ?? "");
    setTimeoutValue(String(sandboxWorkflow.timeoutMs));
    setView("steps");
  }

  return <section className="min-w-0 lg:flex lg:h-full lg:min-h-0 lg:flex-col" aria-labelledby={`${group}-heading`}>
    <h1 id={`${group}-heading`} className="studio-page-title mb-3 shrink-0">Chained Testing</h1>
    <div className="min-w-0 rounded-lg border border-line bg-panel lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      <fieldset disabled={running || readOnly} className="flex min-w-0 shrink-0 flex-wrap items-end gap-2 border-b border-line p-3">
        {steps.length > 0 && <Button onClick={loadExample}>Load Sandbox Example</Button>}
        <Button className="mr-auto" disabled={readOnly || steps.length >= MAX_WORKFLOW_STEPS} onClick={() => appendRequest({ method: "GET", url: "" })}>
          <Plus size={14} aria-hidden="true" />Add step
        </Button>
        <label className="flex flex-wrap items-center gap-2 text-xs">Total timeout (ms)
          <input className="studio-control w-24 font-mono" type="number" min="1" max={MAX_WORKFLOW_TIMEOUT_MS} value={timeout} onChange={(event) => {
            setTimeoutValue(event.target.value); setOutcome(null);
          }} />
        </label>
        <Button variant="primary" disabled={steps.length === 0 || needsExpectedStatus || readOnly || environmentPending} onClick={run}>
          <Play size={14} aria-hidden="true" />{running ? "Running chain…" : "Run chain"}
        </Button>
        {environmentPending && <p className="w-full text-xs text-warning" role="status">Wait for the selected environment to load before running the chain.</p>}
        {needsExpectedStatus && <p className="w-full text-xs text-warning" role="status">Enter an expected HTTP status for every step before running the chain.</p>}
      </fieldset>
      <div className="flex shrink-0 flex-wrap items-center justify-between border-b border-line">
        <Tabs group={group} label="Chain views" value={view} items={workflowViews} onChange={setView} />
        {running && <div className="px-3 py-1"><LoadingState>Running steps in order…</LoadingState></div>}
      </div>
      {stale && <p className="mx-3 my-2 text-xs text-warning" role="status">Outdated chain results. Run the chain with the current environment to refresh them.</p>}
      {error && <p role="alert" className="m-2 rounded-md bg-negative-bg p-2 wrap-anywhere text-negative">{error}</p>}
      <TabPanel group={group} id="steps" active={view === "steps"} className="lg:min-h-0 lg:flex-1">
      {selected ? <div className="grid min-w-0 lg:h-full lg:grid-cols-[13rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <div className="min-w-0 border-b border-line bg-background p-2 lg:overflow-y-auto lg:overscroll-contain lg:border-r lg:border-b-0">
          <p className="px-2 py-1 text-xs font-medium text-secondary">Steps · {steps.length}/{MAX_WORKFLOW_STEPS}</p>
          <ol className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1">
            {steps.map((step, index) => <li key={step.id} className="min-w-0">
              <button type="button" aria-pressed={step.id === selectedId} onClick={() => selectStep(step.id)}
                className={`grid w-full min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 rounded-md px-2 py-2 text-left ${step.id === selectedId ? "bg-active text-accent-ink" : "hover:bg-hover"}`}>
                <span className="text-xs text-secondary">{index + 1}</span>
                <span className="truncate font-medium" title={step.name}>{step.name || "Untitled step"}</span>
                <span className="col-start-2 flex flex-wrap items-center gap-2"><MethodTag method={step.method} />
                  {result?.steps[index] ? <ExecutionBadge status={result.steps[index].status} />
                    : <StatusBadge tone={hasExpectedStatus(step.expected) ? "neutral" : "warning"}>{running ? "In run" : hasExpectedStatus(step.expected) ? "Pending" : "Needs status"}</StatusBadge>}
                </span>
              </button>
            </li>)}
          </ol>
        </div>
        <fieldset key={selected.id} disabled={running || readOnly} className="min-h-0 min-w-0 lg:overflow-y-auto lg:overscroll-contain">
        <StepEditor step={selected} index={selectedIndex} length={steps.length} running={running || readOnly}
          onEdit={(next) => edit(steps.map((step) => step.id === selectedId ? next : step))}
          onRemove={() => {
            const next = steps.filter((step) => step.id !== selectedId);
            edit(next);
            selectStep((next[selectedIndex] ?? next[selectedIndex - 1])?.id ?? "");
          }}
          onMove={(offset) => {
            const next = [...steps];
            [next[selectedIndex], next[selectedIndex + offset]] = [next[selectedIndex + offset], next[selectedIndex]];
            edit(next);
          }} />
        </fieldset>
      </div> : <EmptyState title="No steps yet" icon={<GitBranch size={18} aria-hidden="true" />}
        action={!readOnly && <Button onClick={loadExample}>Load Sandbox Example</Button>}>
        {readOnly ? "An editor role is required to build or run a chain." : "Add your first request, or try a sandbox chain that passes values between requests."}
      </EmptyState>}
      </TabPanel>
      <TabPanel group={group} id="results" active={view === "results"} className="lg:min-h-0 lg:flex-1 lg:overflow-auto lg:overscroll-contain">
      {result ? <div className="min-w-0 space-y-2 p-3">
      <h2 className="text-[15px] font-semibold">Chain results</h2>
      <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-panel px-3 py-2">
        <ExecutionBadge status={result.status} />
        <span>{result.summary.total} steps</span><span className="text-positive">{result.summary.passed} passed</span><span className="text-negative">{result.summary.failed} failed</span>
        <span className="text-warning">{result.summary.errors} errors</span><span>{result.summary.skipped} skipped</span><span className="font-mono text-xs text-secondary">{result.durationMs.toFixed(1)} ms</span>
      </p>
      <ol className="divide-y divide-line rounded-md border border-line bg-panel">
        {result.steps.map((step, index) => <li key={step.id} className="min-w-0 px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <ExecutionBadge status={step.status} />
            <h3 className="min-w-0 flex-1 font-medium wrap-anywhere">{index + 1}. {step.name}</h3>
            <p className="font-mono text-xs text-secondary">Expected {steps[index]?.expected || "—"} · Actual {step.response?.statusCode ?? "—"} · {step.durationMs.toFixed(1)} ms</p>
          </div>
          {step.message && <p className="mt-1 wrap-anywhere text-negative">{step.message}</p>}
          {step.status === "SKIPPED" && <p className="mt-1 text-secondary">An earlier step stopped the chain.</p>}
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
        </li>)}
      </ol>
      </div> : <EmptyState title={running ? "Chain in progress" : "No chain results yet"}>
        {running ? "Step results will appear when the chain finishes." : "Run your chain to see the status, assertions and extracted values for each step."}
      </EmptyState>}
      </TabPanel>
    </div>
  </section>;
}
