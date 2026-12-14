/** Purpose: Presents approved request and response panels with the real Workbench draft and result state. */

import { useId, useMemo, type CSSProperties } from "react";
import { AlertCircle, ChevronDown, ChevronUp, Clock3, Database, FileJson, Maximize2, Minimize2, Plus, Radio, Trash2 } from "lucide-react";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { sensitiveName } from "@/features/workspace/workspace-data";
import { CodeViewer, CopyButton } from "@/features/playground/workspace-code";
import type { DraftField, DraftRow, RequestDraft } from "@/features/playground/request-draft";
import { Button, Dropdown, Tabs, TabPanel } from "@/features/playground/workspace-controls";
import { ActionMenu } from "./action-menu";
import { Blank, Divider } from "./controls";
import { RequestAuthPanel } from "./request-auth-panel";
import { RequestJsonEditor } from "./request-code-editor";
import { pathParameters, responsePresentation } from "./request-panel-data";
import type { UtilityTab } from "./request-utility";
import type { RequestSection, RequestTab, ResponseSection } from "./request-tabs";

export type PanelLayout = "split" | "request-max" | "response-max" | "request-collapsed" | "response-collapsed";
export type EditorIssue = { field?: DraftField; message: string };
const formats = [
  { value: "json", label: "JSON" },
  { value: "text", label: "Raw text", disabled: true, reason: "Raw text request bodies are not supported yet." },
] as const;
function displayCount(label: string, count: number) { return count ? `${label} · ${count}` : label; }

function PairEditor({ rows, onChange, kind, credentialName }: {
  rows: DraftRow[]; onChange: (rows: DraftRow[]) => void; kind: "Header" | "Parameter"; credentialName?: string;
}) {
  const update = (id: number, property: "key" | "value", value: string) =>
    onChange(rows.map((row) => row.id === id ? { ...row, [property]: value } : row));
  const add = () => onChange([...rows, { id: Math.max(-1, ...rows.map((row) => row.id)) + 1, key: "", value: "" }]);
  return <div className="dp-pair-editor">
    <table className="dp-table"><thead><tr><th>Name</th><th>Value</th><th aria-label="Actions" /></tr></thead><tbody>
      {rows.map((row, index) => <tr key={row.id}>
        <td><input className="studio-control" aria-label={`${kind} ${index + 1} name`} value={row.key}
          onChange={(event) => update(row.id, "key", event.target.value)} /></td>
        <td><input className="studio-control" aria-label={`${kind} ${index + 1} value`} autoComplete="off"
          type={sensitiveName.test(row.key) || Boolean(credentialName && row.key.toLowerCase() === credentialName.toLowerCase()) ? "password" : "text"}
          value={row.value} onChange={(event) => update(row.id, "value", event.target.value)} /></td>
        <td><Button variant="quiet" title={`Remove ${kind.toLowerCase()}`} aria-label={`Remove ${kind.toLowerCase()} ${index + 1}`}
          onClick={() => onChange(rows.filter((entry) => entry.id !== row.id))}><Trash2 size={14} /></Button></td>
      </tr>)}
    </tbody></table>
    <Button onClick={add}><Plus size={14} />Add {kind.toLowerCase()}</Button>
  </div>;
}

function RequestPanel({ tab, update, issue, layout, setLayout, readonly, selectRequest }: {
  tab: RequestTab; update: (patch: Partial<RequestDraft>) => void; issue?: EditorIssue; layout: PanelLayout;
  setLayout: (layout: PanelLayout) => void; readonly: boolean; selectRequest: (section: RequestSection) => void;
}) {
  const group = useId();
  const { draft } = tab;
  const bodyAllowed = draft.method !== "GET" && draft.method !== "HEAD";
  const section = tab.requestSection ?? (bodyAllowed && draft.bodyText ? "body" : "headers");
  const path = pathParameters(draft.url);
  const actions = panelActions("request", layout, setLayout);
  const items = [
    ["headers", displayCount("Headers", draft.headers.length)],
    ["params", displayCount("Params", draft.queries.length)],
    ["path", displayCount("Path", path.length)],
    ["body", displayCount("Body", Number(Boolean(draft.bodyText)))],
    ["auth", "Auth"],
  ] as const;
  return <section className="dp-request-panel" aria-label="Request editor">
    <div className="dp-tab-line dp-request-tabs"><strong className="dp-collapsed-title">Request</strong>
      <Tabs label="Request configuration" group={group} items={items} value={section} onChange={selectRequest} />{actions}
    </div>
    <div className="dp-config-content">
      {issue?.field === section && section !== "body" && <p className="dp-field-error px-3 py-2" role="alert">{issue.message}</p>}
      <fieldset disabled={readonly} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TabPanel group={group} id="headers" active={section === "headers"} className="min-h-0 flex-1">
          <PairEditor kind="Header" rows={draft.headers} credentialName={draft.auth.type === "api-key" ? draft.auth.name : undefined}
            onChange={(headers) => update({ headers })} />
        </TabPanel>
        <TabPanel group={group} id="params" active={section === "params"} className="min-h-0 flex-1">
          <PairEditor kind="Parameter" rows={draft.queries} credentialName={draft.auth.type === "api-key" ? draft.auth.name : undefined}
            onChange={(queries) => update({ queries })} />
        </TabPanel>
        <TabPanel group={group} id="path" active={section === "path"} className="min-h-0 flex-1">
          <div className="dp-config-form"><span className="dp-preview-chip">Path parameters preview</span>
            {path.length > 0 ? <table className="dp-table"><thead><tr><th>Parameter</th><th>Source</th></tr></thead><tbody>
              {path.map((name) => <tr key={name}><td><code>{name}</code></td><td>Request URL</td></tr>)}
            </tbody></table> : <p>Add a placeholder such as <code>/:productId</code> to the URL to see it listed here.</p>}
          </div>
        </TabPanel>
        <TabPanel group={group} id="body" active={section === "body"} className="dp-body-editor flex min-h-0 flex-1 flex-col">
          {!bodyAllowed && <div className="dp-body-unavailable">Body unavailable for {draft.method} requests.</div>}
          <div className="dp-body-input" hidden={!bodyAllowed}>
            <div className="dp-format-line">
              <Dropdown label="Body format" value={"json" as (typeof formats)[number]["value"]} options={formats}
                prefix={<FileJson size={14} />} disabled={readonly} onChange={() => {}} />
            </div>
            <RequestJsonEditor className="dp-json-request" label="JSON request body" value={draft.bodyText}
              onChange={(bodyText) => update({ bodyText })} disabled={readonly || !bodyAllowed} sessionRef={tab.bodyEditorSessionRef} error={issue?.field === "body" ? issue.message : undefined} fill validateWhileEditing={false} />
          </div>
        </TabPanel>
        <TabPanel group={group} id="auth" active={section === "auth"} className="min-h-0 flex-1">
          <RequestAuthPanel draft={draft.auth} disabled={readonly} onChange={(auth) => update({ auth })} />
        </TabPanel>
      </fieldset>
    </div>
  </section>;
}

function panelActions(panel: "request" | "response", layout: PanelLayout, setLayout: (layout: PanelLayout) => void) {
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

function ResponsePanel({ result, tab, setTab, pretty, setPretty, busy, canSend, stale, openUtility, layout, setLayout }: {
  result: RequestExecutionResult | null; tab: ResponseSection; setTab: (tab: ResponseSection) => void; pretty: boolean; setPretty: (pretty: boolean) => void;
  busy: boolean; canSend: boolean; stale: boolean; openUtility: (tab: UtilityTab) => void; layout: PanelLayout; setLayout: (layout: PanelLayout) => void;
}) {
  const group = useId();
  const response = result?.kind === "response" ? result : undefined;
  const presentation = useMemo(() => response ? responsePresentation(response) : undefined, [response]);
  const { json = false, prettyBody = "", rawBody = "", headersText = "", bytes = 0 } = presentation ?? {};
  const body = tab === "headers" ? headersText : tab === "raw" || !pretty ? rawBody : prettyBody;
  const headerCount = response?.headers.length ?? 0;
  const contentType = response?.headers.find(([name]) => name.toLowerCase() === "content-type")?.[1];
  const encoding = contentType?.match(/charset\s*=\s*"?([^;\s"]+)/i)?.[1] ?? (json ? "UTF-8" : undefined);
  const mediaType = contentType?.split(";", 1)[0].trim();
  const statusTone = response ? response.statusCode < 400 ? "positive" : response.statusCode < 500 ? "warning" : "negative" : "neutral";
  const tabs = [["body", "Body"], ["headers", displayCount("Headers", headerCount)], ["raw", "Raw"]] as const;
  const actions = panelActions("response", layout, setLayout);
  const errors = { "invalid-request": "Invalid request", "network-error": "Network error", timeout: "Request timed out", cancelled: "Cancelled" };
  return <section className="dp-response-panel" aria-label="Response editor" aria-busy={busy}>
    <div className="dp-response-top">
      <div className="dp-response-title"><Radio size={15} /><strong id="dp-response-heading" tabIndex={-1}>Response</strong></div>
      {response && <div className="dp-response-meta" role="status" aria-label="Response metadata">
        <span className="dp-status" data-tone={statusTone}><i className="dp-dot" />HTTP {response.statusCode}</span>
        <span><Clock3 size={13} />{response.durationMs.toFixed(1)} ms</span>
        <span title="UTF-8 size of the compact captured body after redaction; excludes headers and is not network transfer size"><Database size={13} />{bytes} B</span>
      </div>}
      {actions}
    </div>
    <div className="dp-tab-line dp-response-tabs">
      <Tabs label="Response views" group={group} value={tab} items={tabs} onChange={setTab} />
      <ActionMenu label="Response tools" actions={[{ label: "Open utility panel", run: () => openUtility("tests") }]} />
    </div>
    {busy && <div className="dp-result-notice" role="status">{response ? "Waiting for sandbox response… Showing the previous response." : "Waiting for sandbox response…"}</div>}
    {stale && <div className="dp-result-notice text-warning" role="status">Request configuration changed. This response may be outdated.</div>}
    <div role="tabpanel" aria-labelledby={`${group}-tab-${tab}`} id={`${group}-panel-${tab}`} className="dp-response-content" aria-busy={busy}>
      {!result && !busy && <Blank title="No response yet" action={canSend && <Button form="studio-send-request" type="submit">Send request</Button>}>
        {canSend ? "Send the current request to inspect its status, body and headers." : "Results will appear here when request execution is available."}
      </Blank>}
      {!busy && result && result.kind !== "response" && <div className="dp-blank" role="alert"><AlertCircle size={21} className="text-negative" />
        <strong>{errors[result.kind]}</strong><p>{result.message}</p>{result.durationMs > 0 && <p>{result.durationMs.toFixed(1)} ms</p>}
        {canSend && <Button onClick={() => {
          const form = document.getElementById("studio-send-request");
          if (form instanceof HTMLFormElement) form.requestSubmit();
        }}>Retry</Button>}
      </div>}
      {response && <>
        <div className="dp-viewer-bar">
          <div><FileJson size={14} />{tab === "headers" ? "HTTP headers" : tab === "raw" ? json ? "Compact captured JSON" : "Captured text" : pretty ? json ? "JSON" : "Text" : json ? "Compact JSON" : "Text"}
          {encoding && <span title={mediaType ? `Content-Type: ${mediaType}` : undefined}>{encoding.toUpperCase()}</span>}</div>
          <div>{tab === "body" && <Button variant="quiet" disabled={!json} title={!json ? "Formatting is available for JSON responses." : undefined}
            onClick={() => setPretty(!pretty)}>{pretty ? "Compact" : "Format"}</Button>}
            <CopyButton text={body} label="Copy response" disabled={!body} /></div>
        </div>
        {tab === "headers" ? response.headers.length > 0
          ? <div className="dp-response-scroll"><table className="dp-table dp-headers"><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody>
            {response.headers.map(([name, value], index) => <tr key={`${name}-${index}`}><td>{name}</td><td>{value}</td></tr>)}
          </tbody></table></div> : <Blank title="No response headers">The response did not include headers.</Blank>
          : (tab === "raw" ? rawBody : body) === "" ? <Blank title="Empty response body">The response body is empty.</Blank>
            : <div className="dp-response-scroll dp-numbered"><pre aria-hidden="true" className="dp-line-numbers">{body.split("\n").map((_, index) => index + 1).join("\n")}</pre>
              <CodeViewer text={body} json={tab === "body" && pretty && json} label={tab === "raw" ? "Raw response" : "Response body"} />
            </div>}
      </>}
    </div>
  </section>;
}

export function RequestPanels({ tab, update, issue, split, setSplit, layout, setLayout, busy, canSend, stale, readonly, selectRequest, selectResponse, setResponsePretty, openUtility } : {
  tab: RequestTab; update: (patch: Partial<RequestDraft>) => void; issue?: EditorIssue;
  split: number; setSplit: (value: number) => void; layout: PanelLayout; setLayout: (value: PanelLayout) => void;
  selectRequest: (section: RequestSection) => void; selectResponse: (section: ResponseSection) => void;
  setResponsePretty: (pretty: boolean) => void; openUtility: (tab: UtilityTab) => void;
  busy: boolean; canSend: boolean; stale: boolean; readonly: boolean;
}) {
  return <div className="dp-split" data-layout={layout} style={{ "--dp-split": `${split}%` } as CSSProperties}>
    <RequestPanel tab={tab} update={update} issue={issue} layout={layout} setLayout={setLayout} readonly={readonly} selectRequest={selectRequest} />
    {layout === "split" && <Divider axis="y" label="Resize request and response panels" value={split} min={20} max={75} onChange={setSplit} reset={() => setSplit(44)} />}
    <ResponsePanel result={tab.reply?.result ?? null} tab={tab.responseSection ?? "body"} setTab={selectResponse}
      pretty={tab.responsePretty ?? true} setPretty={setResponsePretty} busy={busy} canSend={canSend}
      stale={stale} openUtility={openUtility} layout={layout} setLayout={setLayout} />
  </div>;
}
