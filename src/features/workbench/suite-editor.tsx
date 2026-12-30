/** Purpose: Provides a visual test suite editor with optional JSON editing and explicit saves. */

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Copy, Plus, Trash2 } from "lucide-react";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { TestCase } from "@/engine/types/test.types";
import { MAX_PLAYGROUND_ASSERTIONS, type PlaygroundTestConfig } from "@/features/playground/playground-test-config";
import { assertionDrafts, buildResponseAssertions, type AssertionDraft } from "@/features/playground/workspace-assertions";
import { Button, MethodSelect, Notice } from "@/features/playground/workspace-controls";
import { parseJson } from "@/features/playground/workspace-code";
import { nameOf, object } from "@/features/workspace/workspace-data";
import { checkedPayload } from "@/engine/executor/requestPayload";
import { AssertionTable } from "./assertion-table";
import { Dialog } from "./controls";
import { RequestJsonEditor } from "./request-code-editor";

type CaseDraft = { id: string; name: string; request: HttpRequest; body: string; headers: string; assertions: AssertionDraft[]; origin?: TestCase["origin"] };
type Definition = { generation: PlaygroundTestConfig | null; cases: TestCase[] };
function fromCase(item: TestCase): CaseDraft {
  return { ...item, id: crypto.randomUUID(), body: JSON.stringify(item.request.body, null, 2) ?? "",
    headers: JSON.stringify(item.request.headers ?? {}, null, 2), assertions: assertionDrafts(item.assertions) };
}

function toCase(item: CaseDraft, index: number): TestCase {
  const { request } = item;
  const headers = object(parseJson(item.headers));
  if (Object.values(headers).some((value) => typeof value !== "string")) throw new Error("Use string values for request headers.");
  if (!request.url.trim() || !/^(https?:\/\/|\{\{[^}]+\}\})/i.test(request.url)) throw new Error("Enter an HTTP, HTTPS or variable-based URL.");
  checkedPayload(request.payload, false);
  if (!item.assertions.length) throw new Error("Add at least one assertion.");
  return { id: "manual-" + (index + 1), name: nameOf(item.name), origin: item.origin,
    request: { ...request, headers: headers as Record<string, string>, body: item.body.trim() ? parseJson(item.body) as JsonValue : undefined },
    assertions: buildResponseAssertions(item.assertions) };
}

export function SuiteEditor({ initial, name, buildRequest, save, close, destination }: {
  destination?: ReactNode;
  initial: Definition; name: string; buildRequest: () => HttpRequest; save: (name: string, definition: Definition) => Promise<void>; close: () => void;
}) {
  const [title, setTitle] = useState(name);
  const [cases, setCases] = useState(() => initial.cases.map(fromCase));
  const [generation, setGeneration] = useState(initial.generation);
  const [selected, setSelected] = useState(0);
  const [advanced, setAdvanced] = useState<string>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const item = cases[selected];
  function update(change: Partial<CaseDraft>) {
    setCases(cases.map((row, index) => index === selected ? { ...row, ...change } : row));
    setError("");
  }
  function add(copy = false) {
    try {
      const next = copy ? { ...item, id: crypto.randomUUID(), name: item.name.slice(0, 95) + " copy" }
        : fromCase({ id: "", name: "Test case " + (cases.length + 1), request: buildRequest(), assertions: [{ type: "status", expected: 200 }] });
      setCases([...cases, next]);
      setSelected(cases.length);
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Complete the request first."); }
  }
  function move(offset: number) {
    const next = [...cases];
    next.splice(selected, 1);
    next.splice(selected + offset, 0, item);
    setCases(next);
    setSelected(selected + offset);
  }
  function definition() {
    if (!cases.length && !generation) throw new Error("Add a test case or generate tests first.");
    return { generation, cases: cases.map((row, index) => {
      try { return toCase(row, index); }
      catch (cause) { setSelected(index); throw new Error("Case " + (index + 1) + ". " + (cause as Error).message); }
    }) };
  }
  async function submit() {
    if (pending) return;
    setError("");
    try {
      const value = definition();
      setPending(true);
      await save(nameOf(destination && name || title), value);
      close();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the suite."); }
    finally { setPending(false); }
  }
  function toggleAdvanced() {
    try {
      if (advanced === undefined) setAdvanced(JSON.stringify(definition(), null, 2));
      else {
        const value = object(parseJson(advanced));
        if (!Array.isArray(value.cases) || value.cases.length > 25) throw new Error("Use a cases array with at most 25 entries.");
        const next = value.cases.map((row) => fromCase(row as TestCase));
        next.forEach(toCase);
        setCases(next);
        setSelected(0);
        setGeneration((value.generation ?? null) as PlaygroundTestConfig | null);
        setAdvanced(undefined);
      }
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Check the suite definition."); }
  }
  return <Dialog title={name ? "Edit test suite" : "New test suite"} className="dp-suite-editor" close={() => { if (!pending) close(); }} locked={pending} restoreFocus>
    <fieldset disabled={pending} className="grid min-w-0 gap-3">
      {destination}
      <label className="dp-field">Suite name<input className="studio-control" value={destination && name || title} readOnly={!!destination && !!name} maxLength={100} onChange={(event) => setTitle(event.target.value)} /></label>
      {generation && <p className="text-secondary">Generated cases use {generation.fields.length} field rules and expected status {generation.successStatus}. Edit these rules in Testing.</p>}
      {advanced !== undefined ? <RequestJsonEditor className="min-h-64 overflow-auto" label="Suite definition JSON" value={advanced} onChange={setAdvanced} /> :
        <div className="dp-suite-grid">
          <div className="dp-suite-cases">
            <Button disabled={cases.length >= 25} onClick={() => add()}><Plus size={14} />Add case from request</Button>
            {cases.map((row, index) => <button type="button" key={row.id} className="dp-text-button" aria-pressed={selected === index}
              onClick={() => { setSelected(index); setError(""); }}>{row.name || "Untitled case"}</button>)}
          </div>
          {item && <div className="grid min-w-0 gap-2" key={item.id}>
            <div className="dp-pane-toolbar">
              <label className="flex flex-1 items-center gap-2">Test case<input className="studio-control min-w-0 flex-1" value={item.name} maxLength={100} onChange={(event) => update({ name: event.target.value })} /></label>
              <Button title="Move up" aria-label="Move up" disabled={!selected} onClick={() => move(-1)}><ArrowUp size={14} /></Button>
              <Button title="Move down" aria-label="Move down" disabled={selected === cases.length - 1} onClick={() => move(1)}><ArrowDown size={14} /></Button>
              <Button title="Duplicate test case" aria-label="Duplicate test case" disabled={cases.length >= 25} onClick={() => add(true)}><Copy size={14} /></Button>
              <Button title="Delete test case" aria-label="Delete test case" onClick={() => { setCases(cases.filter((_, index) => index !== selected)); setSelected(Math.max(0, selected - 1)); }}><Trash2 size={14} /></Button>
            </div>
            <div className="flex gap-2">
              <MethodSelect value={item.request.method} onChange={(method) => update({ request: { ...item.request, method } })} />
              <input aria-label="Request URL" className="studio-control min-w-0 flex-1 font-mono" value={item.request.url} onChange={(event) => update({ request: { ...item.request, url: event.target.value } })} />
            </div>
            <details className="group"><summary className="dp-disclosure"><ChevronRight size={14} />Request inputs</summary>
              <label className="dp-field">Timeout (ms)<input type="number" className="studio-control" value={item.request.timeoutMs ?? ""} onChange={(event) => update({ request: { ...item.request, timeoutMs: Number(event.target.value) || undefined } })} /></label>
              <RequestJsonEditor className="max-h-40 overflow-auto" label="Request headers" value={item.headers} onChange={(headers) => update({ headers })} />
              {item.request.payload ? <p>Existing {item.request.payload.kind} payload. Use Advanced to edit it.</p> :
                <RequestJsonEditor className="max-h-40 overflow-auto" label="Request body" value={item.body} onChange={(body) => update({ body })} />}
            </details>
            <AssertionTable drafts={item.assertions} limit={MAX_PLAYGROUND_ASSERTIONS} onChange={(assertions) => update({ assertions })} />
          </div>}
        </div>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="dp-dialog-actions">
        <Button onClick={toggleAdvanced}>{advanced === undefined ? "Advanced JSON" : "Apply JSON"}</Button>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={advanced !== undefined || !(destination && name || title).trim()} onClick={submit}>{pending ? "Saving…" : destination && name ? "Append cases" : "Save test suite"}</Button>
      </div>
    </fieldset>
  </Dialog>;
}
