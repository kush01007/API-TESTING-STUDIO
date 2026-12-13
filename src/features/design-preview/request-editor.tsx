/** Purpose: Renders the request editor and stacked fixture response with independent scrolling. */

import { useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRight, Braces, ChevronDown, ChevronUp, CircleAlert, Clock3, Database, FileJson, LoaderCircle, Maximize2, Minimize2, Pencil, Plus, Radio, Save, Send, Trash2, X } from "lucide-react";
import { Button, Dropdown, MethodSelect, SecretInput, Tabs } from "@/features/playground/workspace-controls";
import { ActionMenu } from "@/features/workbench/action-menu";
import { CodeViewer, CopyButton } from "@/features/playground/workspace-code";
import { statusNames, type Draft, type Environment, type Pair, type Reply, type View } from "./demo-data";
import { ActionButton, Blank, Divider, InlineName, type NameInput } from "./preview-controls";
import { PreviewJsonEditor } from "./preview-code-editor";

export type ConfigTab = "headers" | "params" | "path" | "body" | "auth";
export type ResponseTab = "body" | "headers" | "raw";
export const defaultPanelSplit = 44;
type Panel = "request" | "response";
export type PanelLayout = "split" | `${Panel}-${"max" | "collapsed"}`;
export const editorViews = ["apis", "testing", "regression"] as const;
const formats = [
  { value: "json", label: "JSON" }, { value: "text", label: "Raw text" },
];
const authOptions = [{ value: "none", label: "No authentication" }, { value: "bearer", label: "Bearer token" }, { value: "api-key", label: "API key" }];

export function RequestToolbar({ draft, update, environment, environments, setEnvironment, dirty, busy, validation, submit, cancel, save, options, rename, naming, commitName, cancelName }: {
  draft: Draft; update: (patch: Partial<Draft>) => void; environment: string; environments: Environment[]; setEnvironment: (id: string) => void;
  dirty: boolean; busy: boolean; validation?: "url" | "body"; submit: () => void; cancel: () => void; save: () => void;
  options: Parameters<typeof ActionMenu>[0]["actions"];
  rename: () => void; naming: NameInput | null; commitName: (name: string) => void; cancelName: (restoreFocus: boolean) => void;
}) {
  return <header className="dp-request-header">
    <div className="dp-context">
      <div className="dp-request-title">
        <span className="dp-request-icon" aria-hidden="true"><Braces size={15} /></span>
        <div className="dp-title-line">{naming ? <><h1 className="sr-only">{draft.name}</h1>
          <InlineName label="Rename current request" input={naming} commit={commitName} cancel={cancelName} /></>
          : <h1><Button id="dp-rename-current-request" variant="quiet" className="dp-title-name" title="Rename request" onClick={rename}
            onKeyDown={(event) => { if (event.key === "F2") { event.preventDefault(); rename(); } }}>
            <span>{draft.name}</span><Pencil size={13} aria-hidden="true" />
          </Button></h1>}</div>
      </div>
      <div className="dp-context-actions">
        <Dropdown label="Environment" value={environment} onChange={setEnvironment} options={[{ value: "", label: "No environment" }, ...environments]}
          prefix={<span aria-hidden="true" data-tone={environments.find(({ value }) => value === environment)?.tone} className="dp-dot" />}
          className="dp-environment-choice" />
        <ActionButton variant="secondary" onClick={save} className="dp-save" reason={naming ? "Confirm or cancel the request name first." : undefined}
          aria-label={dirty ? "Save request, unsaved changes" : "Save request"} title={dirty ? "Unsaved changes · Ctrl S to save" : "Save request · Ctrl S"}><Save size={14} /><span>Save</span>{dirty && <i className="dp-dot" aria-hidden="true" />}</ActionButton>
        <ActionMenu label="Request options" actions={options} />
      </div>
    </div>
    <form className="dp-execute" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <div className="dp-url-group">
        <MethodSelect value={draft.method} onChange={(method) => update({ method })} className="dp-method" />
        <input id="dp-request-url" aria-label="Request URL" aria-invalid={validation === "url"} aria-describedby={validation === "url" ? "dp-url-error" : undefined}
          spellCheck={false} placeholder="{{baseUrl}}/v1/resource" value={draft.url}
          onChange={(event) => update({ url: event.target.value })} />
      </div>
      <ActionButton id="dp-send" type="submit" variant="primary" reason={busy ? "A simulated request is running. Cancel it or wait for the response." : undefined}
        className="dp-send" title="Send simulated request · Ctrl Enter">{busy ? <LoaderCircle size={14} className="dp-spinner" /> : <Send size={14} />}{busy ? "Sending…" : "Send"}</ActionButton>
      {busy && <Button onClick={cancel} aria-label="Cancel simulated request"><X size={14} /><span className="dp-cancel-label">Cancel</span></Button>}
    </form>
    {validation === "url" && <p id="dp-url-error" className="dp-field-error" role="alert">Enter a request URL before sending.</p>}
  </header>;
}

export function EditorNav({ view, setView }: { view: View; setView: (view: View) => void }) {
  return <nav aria-label="Request tools" className="dp-editor-nav">
    {editorViews.map((item, index) => <button key={item} type="button" onClick={() => setView(item)} aria-current={view === item ? "page" : undefined}>
      {["Request", "Tests", "Regression"][index]}
    </button>)}
  </nav>;
}

function PairEditor({ rows, onChange, kind }: { rows: Pair[]; onChange: (rows: Pair[]) => void; kind: string }) {
  return <div className="dp-pair-editor">
    <table className="dp-table"><thead><tr><th>Name</th><th>Value</th><th aria-label="Actions" /></tr></thead><tbody>
      {rows.map((row, index) => <tr key={index}><td><input className="studio-control" aria-label={`${kind} ${index + 1} name`} value={row.name}
        onChange={(event) => onChange(rows.map((entry, i) => i === index ? { ...entry, name: event.target.value } : entry))} /></td>
        <td><input className="studio-control" type={/authorization|token|password|secret|api[_-]?key|cookie/i.test(row.name) ? "password" : "text"}
          aria-label={`${kind} ${index + 1} value`} value={row.value}
          onChange={(event) => onChange(rows.map((entry, i) => i === index ? { ...entry, value: event.target.value } : entry))} /></td>
        <td><Button variant="quiet" title={`Remove ${kind.toLowerCase()}`} aria-label={`Remove ${kind.toLowerCase()} ${index + 1}`}
          onClick={() => onChange(rows.filter((_, i) => i !== index))}><Trash2 size={14} /></Button></td></tr>)}
    </tbody></table>
    <Button onClick={() => onChange([...rows, { name: "", value: "" }])}><Plus size={14} />Add {kind.toLowerCase()}</Button>
  </div>;
}

function RequestPanel({ draft, update, tab, setTab, tools, bodyError }: {
  draft: Draft; update: (patch: Partial<Draft>) => void; tab: ConfigTab; setTab: (tab: ConfigTab) => void; tools: ReactNode; bodyError: boolean;
}) {
  const group = useId();
  const path = [...draft.url.matchAll(/\/:([\w-]+)/g)].map((match) => match[1]);
  const count = (label: string, amount: number) => amount ? `${label} · ${amount}` : label;
  return <section className="dp-request-panel" aria-label="Request editor">
    <div className="dp-tab-line dp-request-tabs"><strong className="dp-collapsed-title">Request</strong><Tabs label="Request configuration" group={group} value={tab} onChange={setTab}
      items={[["headers", count("Headers", draft.headers.length)], ["params", count("Params", draft.params.length)],
        ["path", count("Path", path.length)], ["body", count("Body", Number(Boolean(draft.body)))], ["auth", "Auth"]]} />{tools}</div>
    <div role="tabpanel" aria-labelledby={`${group}-tab-${tab}`} id={`${group}-panel-${tab}`} className="dp-config-content">
      {tab === "body" && <>
        <div className="dp-format-line">
          <Dropdown label="Body format" value={draft.format} options={formats} onChange={(format) => update({ format })} prefix={<FileJson size={14} />} />
          {bodyError && <span className="dp-field-error" role="alert">Correct the invalid JSON before sending.</span>}
        </div>
        {draft.format === "json"
          ? <PreviewJsonEditor className="dp-json-request" value={draft.body} onChange={(body) => update({ body })} label="JSON request body" fill />
          : <textarea className="dp-raw-input" aria-label="Raw body" value={draft.body} onChange={(event) => update({ body: event.target.value })} />}
      </>}
      {tab === "headers" && <PairEditor rows={draft.headers} onChange={(headers) => update({ headers })} kind="Header" />}
      {tab === "params" && <PairEditor rows={draft.params} onChange={(params) => update({ params })} kind="Parameter" />}
      {tab === "path" && <div className="dp-config-form"><span className="dp-preview-chip">Path parameters preview</span>
        {path.length > 0 ? <table className="dp-table"><thead><tr><th>Parameter</th><th>Source</th></tr></thead><tbody>
          {path.map((name, index) => <tr key={index}><td><code>{name}</code></td><td>Request URL</td></tr>)}</tbody></table>
          : <p>Add a placeholder such as <code>/:productId</code> to the URL to see it listed here.</p>}
      </div>}
      {tab === "auth" && <div className="dp-config-form">
        <label className="dp-field">Authentication type<Dropdown label="Authentication type" value={draft.auth} options={authOptions}
          onChange={(auth) => update({ auth, token: "" })} /></label>
        {draft.auth !== "none" && <SecretInput label={draft.auth === "bearer" ? "Bearer token" : "API key"} value={draft.token}
          onChange={(event) => update({ token: event.target.value })} autoComplete="off" />}
        <p>Authentication values stay in the open draft. Simulated requests use local fixtures.</p>
      </div>}
    </div>
  </section>;
}

function ResponsePanel({ reply, tab, setTab, send, openUtility, pretty, togglePretty, tools, stale, busy }: {
  reply: Reply; tab: ResponseTab; setTab: (tab: ResponseTab) => void; send: () => void;
  openUtility: (tab: UtilityTab) => void; pretty: boolean; togglePretty: () => void; tools: ReactNode; stale: boolean; busy: boolean;
}) {
  const group = useId();
  const response = reply.kind === "response" ? reply.response : null;
  const size = response ? new TextEncoder().encode(JSON.stringify(response.body)).length + new TextEncoder().encode(response.headers.map(([key, value]) => `${key}: ${value}\r\n`).join("")).length : 0;
  const prettyBody = response ? JSON.stringify(response.body, null, 2) : "";
  const rawBody = response ? JSON.stringify(response.body) : "";
  const headers = response?.headers.map(([name, value]) => `${name}: ${value}`).join("\n") ?? "";
  const body = tab === "headers" ? headers : tab === "raw" || !pretty ? rawBody : prettyBody;
  return <section className="dp-response-panel" aria-label="Response editor">
    <div className="dp-response-top">
      <div className="dp-response-title"><Radio size={15} /> <strong id="dp-response-heading" tabIndex={-1}>Response</strong><span className="dp-preview-chip">Simulated</span></div>
      {response && <div className="dp-response-meta" role="status" aria-label="Simulated response metadata">
        <span className="dp-status" data-tone={response.statusCode < 400 ? "positive" : response.statusCode < 500 ? "warning" : "negative"}>
          <i className="dp-dot" />{response.statusCode} {statusNames[response.statusCode]}
        </span>
        <span><Clock3 size={13} />{response.durationMs} ms</span><span><Database size={13} />{size} B</span>
      </div>}{tools}
    </div>
    <div className="dp-tab-line dp-response-tabs">
      <Tabs label="Response format" group={group} value={tab} onChange={setTab}
        items={[["body", "Body"], ["headers", response ? `Headers · ${response.headers.length}` : "Headers"], ["raw", "Raw"]]} />
      <ActionMenu label="Response tools" actions={[
        { label: "Open utility panel", run: () => openUtility("tests") },
      ]} />
    </div>
    {busy && <div className="dp-result-notice" role="status"><LoaderCircle className="dp-spinner" size={14} /> Waiting for simulated response</div>}
    {stale && <div className="dp-result-notice text-warning" role="status">Request configuration changed. This response may be outdated.</div>}
    <div role="tabpanel" aria-labelledby={`${group}-tab-${tab}`} id={`${group}-panel-${tab}`} className="dp-response-content" aria-busy={busy}>
      {reply.kind === "empty" && !busy && <Blank title="No response yet" action={<Button variant="quiet" onClick={send}>Send request <ArrowUpRight size={13} /></Button>}>Send this request to inspect a simulated response.</Blank>}
      {reply.kind === "error" && <div className="dp-blank" role="alert"><CircleAlert size={21} className="text-negative" /><strong>Request could not complete</strong><p>{reply.message}</p><ActionButton reason={busy ? "A simulated request is running." : undefined} onClick={send}>Retry</ActionButton></div>}
      {response && <>
        <div className="dp-viewer-bar">
          <div><FileJson size={14} />{tab === "headers" ? "HTTP headers" : tab === "raw" ? "Raw body" : pretty ? "JSON" : "Compact JSON"} <span>UTF-8</span></div>
          <div>{tab === "body" && <Button variant="quiet" onClick={togglePretty}>{pretty ? "Compact" : "Format"}</Button>}<CopyButton text={body} label="Copy response" /></div>
        </div>
        {tab === "headers" ? <div className="dp-response-scroll"><table className="dp-table dp-headers"><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody>
          {response.headers.map(([name, value]) => <tr key={name}><td>{name}</td><td>{value}</td></tr>)}</tbody></table></div>
          : <div className="dp-response-scroll dp-numbered">
            <pre aria-hidden="true" className="dp-line-numbers">{body.split("\n").map((_, index) => index + 1).join("\n")}</pre>
            <CodeViewer text={body} json={tab === "body" && pretty} label="Response body" />
          </div>}
      </>}
    </div>
  </section>;
}

export function Panels({ draft, update, config, setConfig, reply, response, setResponse, send, openUtility, split, setSplit, pretty, togglePretty, layout, setLayout, stale, busy, bodyError }: {
  draft: Draft; update: (patch: Partial<Draft>) => void; config: ConfigTab; setConfig: (tab: ConfigTab) => void;
  reply: Reply; response: ResponseTab; setResponse: (tab: ResponseTab) => void; send: () => void; openUtility: (tab: UtilityTab) => void;
  split: number; setSplit: (size: number) => void; pretty: boolean; togglePretty: () => void;
  layout: PanelLayout; setLayout: (layout: PanelLayout) => void; stale: boolean; busy: boolean; bodyError: boolean;
}) {
  function panelTools(panel: Panel) {
    const collapsed = layout === `${panel}-collapsed`;
    const maximized = layout === `${panel}-max`;
    const collapseLabel = `${collapsed ? "Expand" : "Collapse"} ${panel} panel`;
    const maximizeLabel = `${maximized ? "Restore" : "Maximize"} ${panel} panel`;
    const CollapseIcon = (panel === "request") === collapsed ? ChevronDown : ChevronUp;
    return <div className="dp-panel-actions">
      <Button variant="quiet" title={collapseLabel} aria-label={collapseLabel} onClick={() => setLayout(collapsed ? "split" : `${panel}-collapsed`)}><CollapseIcon size={14} /></Button>
      {!collapsed && <Button variant="quiet" title={maximizeLabel} aria-label={maximizeLabel} onClick={() => setLayout(maximized ? "split" : `${panel}-max`)}>
        {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
      </Button>}
    </div>;
  }
  return <div className="dp-split" data-layout={layout} style={{ "--dp-split": `${split}%` } as CSSProperties}>
    <RequestPanel draft={draft} update={update} tab={config} setTab={setConfig} tools={panelTools("request")} bodyError={bodyError} />
    {layout === "split" && <Divider axis="y" label="Resize request and response panels" value={split} min={26} max={74} onChange={setSplit} reset={() => setSplit(defaultPanelSplit)} />}
    <ResponsePanel reply={reply} tab={response} setTab={setResponse} send={send} openUtility={openUtility} pretty={pretty} togglePretty={togglePretty} tools={panelTools("response")} stale={stale} busy={busy} />
  </div>;
}

export type UtilityTab = "tests" | "variables";

export function UtilityPanel({ tab, select, close, environment, showTests }: {
  tab: UtilityTab; select: (tab: UtilityTab) => void; close: () => void; environment?: Environment; showTests: () => void;
}) {
  const group = useId();
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, []);
  return <aside ref={panel} className="dp-utility" aria-label="Utility panel preview" onKeyDown={(event) => {
    if (event.key === "Escape") { event.preventDefault(); close(); }
  }}>
    <div className="dp-utility-head">
      <Tabs label="Utility panel views" group={group} value={tab} onChange={select}
        items={[["tests", "Test results"], ["variables", "Variables"]]} />
      <span className="dp-preview-chip">Preview</span>
      <Button variant="quiet" title="Close utility panel" aria-label="Close utility panel" onClick={close}><X size={15} /></Button>
    </div>
    <div className="dp-utility-content" role="tabpanel" id={`${group}-panel-${tab}`} aria-labelledby={`${group}-tab-${tab}`}>
      {tab === "tests" && <p>Review simulated runs in Tests. <Button variant="quiet" onClick={showTests}>Open Tests <ArrowUpRight size={13} /></Button></p>}
      {tab === "variables" && <p><strong>{environment?.label ?? "Environment"}</strong> <code>baseUrl</code> <code>{environment?.host || "Unset"}</code></p>}
    </div>
  </aside>;
}
