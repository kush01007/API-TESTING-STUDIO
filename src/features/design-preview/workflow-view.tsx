/** Purpose: Displays and evaluates a sequential workflow against local response fixtures. */

import { useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { ArrowDown, ArrowUp, GitBranch, LoaderCircle, Play, Plus } from "lucide-react";
import { Button, Dropdown, ExecutionBadge, MethodTag, Tabs } from "@/features/playground/workspace-controls";
import { ActionMenu } from "@/features/workbench/action-menu";
import { HTTP_METHODS } from "@/features/playground/playground-config";
import { AssertionEditor, buildResponseAssertions, type AssertionDraft } from "@/features/playground/workspace-assertions";
import { evaluateAssertions } from "@/engine/assertions/assertionEngine";
import { extractVariable } from "@/engine/chaining/variableExtractor";
import { demoProjects, emptyDraft, fixture, type Draft, type Project, type SavedRequest } from "./demo-data";
import { PageHeading } from "./management-views";
import { ActionButton, Blank, type Notify } from "./preview-controls";
import { focusResult, useSimulation, useUnsavedPage } from "./preview-interactions";

export type ChainStep = {
  id: string; draft: Draft; source?: SavedRequest; expected: string;
  extraction: string; variable: string; assertions: AssertionDraft[];
};

export function chainStep(id: string, draft: Draft, source?: SavedRequest, extraction = "", variable = ""): ChainStep {
  return {
    id, draft: { ...draft, token: "" }, source,
    expected: draft.method === "POST" && source?.id !== "login" ? "201" : "200", extraction, variable, assertions: [],
  };
}

const checkout = demoProjects[0].folders.flatMap((folder) => folder.requests);
export const starterChain = [
  ["login", "body.token", "token"],
  ["products-list", "body.items.0.id", "productId"],
  ["order-create", "body.id", "orderId"],
].map(([id, extraction, variable]) => {
  const source = checkout.find((request) => request.id === id)!;
  const draft = id === "order-create" ? { ...source.draft, body: '{"productId":"{{productId}}","quantity":2}' } : source.draft;
  return chainStep(id, draft, source, extraction, variable);
});

type StepResult = { id: string; status: "PASS" | "FAIL" | "ERROR" | "SKIPPED"; actual?: number; ms?: number; message: string };
type Inspector = "request" | "assertions" | "extraction" | "result";

function simulate(steps: ChainStep[]): StepResult[] {
  const produced = new Set(["baseUrl"]);
  let stopped = false;
  return steps.map((step) => {
    if (stopped) return { id: step.id, status: "SKIPPED", message: "An earlier step did not pass." };
    try {
      const expected = Number(step.expected);
      if (!/^\d{3}$/.test(step.expected) || expected < 100 || expected > 599) throw Error("Enter an expected status between 100 and 599.");
      const missing = [...`${step.draft.url} ${step.draft.body}`.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].find((match) => !produced.has(match[1]));
      if (missing) throw Error(`Variable ${missing[1]} is unavailable at this step.`);
      const reply = fixture(step.draft, step.source);
      if (reply.kind !== "response") throw Error(reply.kind === "error" ? reply.message : "The fixture produced no response.");
      const { response } = reply;
      const actual = response.statusCode;
      const ms = response.durationMs;
      const checked = evaluateAssertions(response, [{ type: "status", expected }, ...buildResponseAssertions(step.assertions)]);
      const failed = checked.results.find((result) => !result.passed);
      if (failed) {
        stopped = true;
        return { id: step.id, status: "FAIL", actual, ms, message: failed.message };
      }
      if (step.extraction || step.variable) {
        if (produced.has(step.variable)) throw Error("Use a variable name that has not been assigned earlier in this chain.");
        extractVariable(response, { name: step.variable, path: step.extraction });
        produced.add(step.variable);
      }
      return { id: step.id, status: "PASS", actual, ms, message: step.variable ? `Captured ${step.variable} for following steps.` : "Response matched the expected checks." };
    } catch (error) {
      stopped = true;
      return { id: step.id, status: "ERROR", message: error instanceof Error ? error.message : "Step configuration could not be evaluated." };
    }
  });
}

export function WorkflowView({ steps, setSteps, project, changed, notify, setRunning }: {
  steps: ChainStep[]; setSteps: Dispatch<SetStateAction<ChainStep[]>>; project?: Project; changed: boolean;
  notify: Notify; setRunning: (running: boolean) => void;
}) {
  const [selected, setSelected] = useState(steps[0]?.id);
  const [inspector, setInspector] = useState<Inspector>("request");
  const [run, setRun] = useState<{ steps: ChainStep[]; results: StepResult[] } | null>(null);
  const [add, setAdd] = useState(false);
  const [source, setSource] = useState("");
  const [canceled, setCanceled] = useState(false);
  const [invalidStep, setInvalidStep] = useState("");
  const simulation = useSimulation();
  const running = simulation.progress !== null;
  const summary = useRef<HTMLParagraphElement>(null);
  const expectedField = useRef<HTMLInputElement>(null);
  const group = useId();
  useUnsavedPage(changed);
  const options = (project?.folders ?? []).flatMap((folder) => folder.requests.map((request) => ({ ...request, label: `${request.draft.method} ${request.draft.name}` })));
  const step = steps.find(({ id }) => id === selected) ?? steps[0];
  const index = steps.findIndex(({ id }) => id === step?.id);
  const outdated = Boolean(run && run.steps !== steps);
  const results = run?.results ?? [];
  const result = results.find(({ id }) => id === step?.id);
  const runReason = running ? "The simulated workflow is running." : !steps.length ? "Add a step before running the workflow." : undefined;
  function patch(change: Partial<ChainStep>) {
    if (running || !step) return;
    setSteps((items) => items.map((entry) => entry.id === step.id ? { ...entry, ...change } : entry));
  }
  function reorder(offset: number) {
    const next = [...steps];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setSteps(next);
  }
  function append() {
    if (running) return;
    const request = options.find(({ id }) => id === source);
    const item = chainStep(crypto.randomUUID(), request?.draft ?? { ...emptyDraft, name: "New step" }, request);
    setSteps([...steps, item]); setSelected(item.id); setInspector("request"); setAdd(false);
  }
  function execute() {
    if (runReason) return;
    const invalid = steps.find(({ expected }) => !/^\d{3}$/.test(expected) || Number(expected) < 100 || Number(expected) > 599);
    if (invalid) {
      setInvalidStep(invalid.id);
      setSelected(invalid.id);
      setInspector("request");
      focusResult(expectedField);
      return;
    }
    const computed = simulate(steps);
    const total = computed.filter(({ status }) => status !== "SKIPPED").length;
    setInvalidStep("");
    setCanceled(false);
    setAdd(false);
    setRunning(true);
    simulation.start(total, () => {
      setRun({ steps, results: computed });
      setSelected((computed.find(({ status }) => status !== "PASS") ?? computed[0]).id);
      setInspector("result");
      setRunning(false);
      focusResult(summary);
    });
  }
  function cancel() {
    simulation.cancel();
    setRunning(false);
    setCanceled(true);
    focusResult(summary);
  }
  function removeStep() {
    if (running || !step) return;
    setSteps((items) => items.filter(({ id }) => id !== step.id));
    notify("Workflow step removed", "info", () => {
      setSteps((items) => [...items.slice(0, index), step, ...items.slice(index)]);
      setSelected(step.id);
    });
  }
  const counts = (status: StepResult["status"]) => results.filter((item) => item.status === status).length;
  return <div className="dp-page dp-workpage">
    <PageHeading icon={<GitBranch size={20} />} title="Chained testing" description="Configure a sequence of requests and inspect simulated handoffs."
      action={<div className="dp-actions"><span className="dp-preview-chip">Simulated workflow</span>{running && <Button onClick={cancel}>Cancel simulation</Button>}
        <ActionButton variant="primary" reason={runReason} onClick={execute}>{running ? <LoaderCircle size={14} className="dp-spinner" /> : <Play size={14} />}{running ? "Running…" : "Run demo chain"}</ActionButton></div>} />
    {changed && <p className="dp-help-line">Workflow edits are kept for this preview session.</p>}
    {running && <p className="dp-result-notice" role="status">Running simulated step {simulation.progress} of {steps.length}…</p>}
    {(canceled || run) && <p ref={summary} tabIndex={-1} className="dp-result-notice" role="status">
      {canceled ? "Simulated workflow canceled." : `Simulation complete. ${counts("PASS")} passed, ${counts("FAIL")} failed, ${counts("ERROR")} errors, ${counts("SKIPPED")} skipped. Select a step to inspect its result.`}
    </p>}
    {outdated && <p className="dp-result-notice text-warning" role="status">Workflow configuration changed. Previous results may be outdated.</p>}
    <div className="dp-workgrid dp-builder">
      <aside className="dp-worknav" aria-label="Workflow steps">
        <div className="dp-pane-heading"><div><h2>Customer checkout</h2><p>{steps.length} sequential steps</p></div><ActionButton variant="quiet" title="Add step" aria-label="Add step" reason={running ? "Wait for the current simulation before adding a step." : undefined} onClick={() => setAdd(!add)}><Plus size={16} /></ActionButton></div>
        {add && <div className="dp-local-form"><Dropdown label="Request for new step" value={source} options={[{ value: "", label: "Blank step" }, ...options.map(({ id, label }) => ({ value: id, label }))]} onChange={setSource} /><Button onClick={append}>Add to workflow</Button></div>}
        <ol className="dp-step-list">
          {steps.map((entry, i) => {
            const outcome = results.find(({ id }) => id === entry.id);
            return <li key={entry.id}><span className="dp-step-number">{i + 1}</span>
              <button type="button" aria-pressed={entry.id === step?.id} onClick={() => setSelected(entry.id)}>
                <span><MethodTag method={entry.draft.method} /> <strong>{entry.draft.name}</strong></span>
                <small>{entry.draft.url || "Configure a URL"}{outcome && <ExecutionBadge status={outcome.status} />}</small>
              </button></li>;
          })}
        </ol>
        {!steps.length && <Blank title="No workflow steps" action={<Button onClick={() => setAdd(true)}>Add a step</Button>}>Start with a saved request or configure a blank step.</Blank>}
      </aside>
      <section className="dp-workpane" aria-label="Workflow inspector">
        {step ? <>
          <div className="dp-pane-heading"><div><h2>{step.draft.name}</h2><p>Step {index + 1} of {steps.length}</p></div><div className="dp-actions">
            <ActionButton title="Move step earlier" aria-label="Move step earlier" reason={running ? "Wait for the current simulation." : index === 0 ? "This is the first step." : undefined} onClick={() => reorder(-1)}><ArrowUp size={14} /></ActionButton>
            <ActionButton title="Move step later" aria-label="Move step later" reason={running ? "Wait for the current simulation." : index === steps.length - 1 ? "This is the last step." : undefined} onClick={() => reorder(1)}><ArrowDown size={14} /></ActionButton>
            {!running && <ActionMenu label="Step options" actions={[{ label: "Remove step", danger: true, run: removeStep }]} />}
          </div></div>
          <div className="dp-tab-line"><Tabs label="Step configuration" group={group} value={inspector} onChange={setInspector}
            items={[["request", "Request"], ["assertions", "Assertions"], ["extraction", "Extraction"], ["result", "Run results"]]} /></div>
          <div className="dp-pane-body" role="tabpanel" id={`${group}-panel-${inspector}`} aria-labelledby={`${group}-tab-${inspector}`}>
            {inspector === "request" && <div className="dp-config-grid">
              <label className="dp-field">Step name<input className="studio-control" value={step.draft.name} disabled={running} onChange={(event) => patch({ draft: { ...step.draft, name: event.target.value } })} /></label>
              <div className="dp-field">Method<Dropdown label="HTTP method" value={step.draft.method} options={HTTP_METHODS.map((value) => ({ value, label: value, content: <MethodTag method={value} /> }))} disabled={running} onChange={(method) => patch({ draft: { ...step.draft, method } })} /></div>
              <label className="dp-field dp-span-all">Request URL<input className="studio-control font-mono" value={step.draft.url} disabled={running} onChange={(event) => patch({ draft: { ...step.draft, url: event.target.value } })} /></label>
              <label className="dp-field">Expected status<input ref={expectedField} type="number" min={100} max={599} className="studio-control" value={step.expected} disabled={running}
                aria-invalid={invalidStep === step.id} aria-describedby={invalidStep === step.id ? `${group}-expected-error` : undefined}
                onWheel={(event) => event.currentTarget.blur()} onChange={(event) => { setInvalidStep(""); patch({ expected: event.target.value }); }} />
                {invalidStep === step.id && <span id={`${group}-expected-error`} role="alert" className="text-negative">Enter a status between 100 and 599.</span>}</label>
              <label className="dp-field dp-span-all">JSON request body<textarea className="studio-control dp-chain-body font-mono" value={step.draft.body} disabled={running} onChange={(event) => patch({ draft: { ...step.draft, body: event.target.value } })} /></label>
              <p className="dp-help-line dp-span-all">This simulation skips later steps after a failure.</p>
            </div>}
            {inspector === "assertions" && <AssertionEditor stepStatus drafts={step.assertions} disabled={running} limit={8} onChange={(assertions) => patch({ assertions })} />}
            {inspector === "extraction" && <div className="dp-config-grid">
              <label className="dp-field">Variable name<input className="studio-control font-mono" value={step.variable} placeholder="productId" disabled={running} onChange={(event) => patch({ variable: event.target.value })} /></label>
              <label className="dp-field">Response path<input className="studio-control font-mono" value={step.extraction} placeholder="body.items.0.id" disabled={running} onChange={(event) => patch({ extraction: event.target.value })} /></label>
              <p className="dp-help-line dp-span-all">Reference an extracted variable in later steps with <code>{"{{variableName}}"}</code>. This preview checks availability and keeps extracted values out of the results.</p>
            </div>}
            {inspector === "result" && (run ? <>
              {result && <><div className="dp-pane-toolbar"><h3>Selected step result</h3><ExecutionBadge status={result.status} /></div><p className="dp-help-line">{result.message}</p></>}
              <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Step</th><th>Expected</th><th>Actual</th><th>Duration</th><th>Result</th></tr></thead><tbody>
                {results.map((entry, i) => <tr key={entry.id}><td><ActionButton className="dp-text-button" variant="quiet"
                  reason={steps.some(({ id }) => id === entry.id) ? undefined : "This step was removed."} onClick={() => setSelected(entry.id)}>{run.steps[i].draft.name}</ActionButton></td>
                  <td>{run.steps[i].expected}</td><td>{entry.actual ?? "—"}</td><td>{entry.ms === undefined ? "—" : `${entry.ms} ms`}</td><td><ExecutionBadge status={entry.status} /></td></tr>)}
              </tbody></table></div>
            </> : <Blank title={running ? "Running simulation" : "No current run"}>Run the chain to inspect these steps.</Blank>)}
          </div>
        </> : <Blank title="Select a workflow step">Add a request to open its configuration inspector.</Blank>}
      </section>
    </div>
  </div>;
}
