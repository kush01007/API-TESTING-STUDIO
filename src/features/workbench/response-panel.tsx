/** Purpose: Displays per-tab redacted responses, safe previews and measured execution details. */

import { useId, useMemo, useState, type ReactNode } from "react";
import { useAgent } from "./local-agents";
import { AlertCircle, Clock3, Database, Download, FileJson, Radio } from "lucide-react";
import type { RequestExecutionResult, RequestInspection } from "@/engine/types/response.types";
import { CodeViewer, CopyButton } from "@/features/playground/workspace-code";
import { Button, Tabs } from "@/features/playground/workspace-controls";
import { sandboxPixel } from "@/features/playground/sandbox-assets";
import { ActionMenu } from "./action-menu";
import { useAssistantEntry } from "./assistant-entry";
import { Blank, SearchField, SearchMatch } from "./controls";
import { responsePresentation } from "./request-panel-data";
import type { UtilityTab } from "./request-utility";
import type { ResponseSection } from "./request-tabs";
import { MAX_HTML_PREVIEW, safeHtmlDocument } from "./safe-response-preview";

const errorLabels = { "invalid-request": "Invalid request", "network-error": "Network error", timeout: "Request timed out", cancelled: "Cancelled" };
const failureLabels = { "invalid-url": "Invalid URL", "blocked-destination": "Destination blocked", unavailable: "Execution unavailable",
  cancelled: "Cancelled", timeout: "Timed out",
  "dns-failure": "DNS resolution failed", "connection-failure": "Connection failed", "tls-failure": "TLS verification failed",
  "request-limit": "Request limit reached", "response-limit": "Response limit reached", "rate-limit": "Rate limit reached" };

export function InspectionDetails({ inspection, pathNames = [] }: { inspection: RequestInspection; pathNames?: string[] }) {
  let address: URL | undefined;
  try { address = new URL(inspection.url); } catch { /* Redaction can replace part of the authority. */ }
  const query = address && [...address.searchParams];
  return <div className="dp-inspection-content">
    <dl className="dp-metadata">
      <div><dt>Method</dt><dd>{inspection.method}</dd></div>
      <div><dt>URL</dt><dd><code>{inspection.url}</code></dd></div>
      {address && <div><dt>Effective path</dt><dd><code>{address.pathname}</code></dd></div>}
      {pathNames.length > 0 && <div><dt>Path parameters</dt><dd>{pathNames.join(", ")}</dd></div>}
      <div><dt>Authentication</dt><dd>{inspection.authentication}</dd></div>
      <div><dt>Request body</dt><dd>{inspection.requestBytes} B</dd></div>
      <div><dt>Timeout</dt><dd>{inspection.timeoutMs} ms</dd></div>
    </dl>
    {Boolean(query?.length) && <HttpFields title="Query parameters" rows={query!} />}
    <HttpFields title="Effective headers" rows={inspection.headers} />
    {Boolean(inspection.cookies?.length) && <HttpFields title="Effective cookies" rows={inspection.cookies!.map((name) => [name, "[redacted]"])} />}
    {Boolean(inspection.variables?.length) && <HttpFields title="Variable substitutions" rows={inspection.variables!.map(({ name, state }) => [name, state])} />}
    {inspection.body !== undefined && <details><summary>Resolved body (redacted)</summary>
      <CodeViewer text={typeof inspection.body === "string" ? inspection.body : JSON.stringify(inspection.body, null, 2)}
        json={typeof inspection.body !== "string"} className="max-h-56" />
    </details>}
  </div>;
}

function HttpFields({ title, rows }: { title: string; rows: readonly [string, string][] }) {
  return <div className="dp-table-wrap" role="region" aria-label={title} tabIndex={0}>
    <table className="dp-table dp-headers"><caption className="sr-only">{title}</caption>
      <thead><tr><th>Name</th><th>Value</th></tr></thead><tbody>
        {rows.map(([name, value], index) => <tr key={index}><td>{name}</td><td>{value}</td></tr>)}
      </tbody></table>
    </div>;
}

function MarkupSource({ source }: { source: string }) {
  const parts = source.split(/(<\/?[A-Za-z][^<>]*>|<!--[\s\S]*?-->)/g);
  return <pre tabIndex={0} aria-label="Markup response source" className="studio-code">
    {parts.map((part, index) => index % 2 ? <span className="text-info" key={index}>{part}</span> : part)}
  </pre>;
}

function download(content: string, filename: string, image = false) {
  const objectUrl = image ? `data:image/png;base64,${sandboxPixel}` : URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = objectUrl; anchor.download = filename;
  anchor.click();
  if (!image) setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function ResponsePanel({ result, tab, setTab, pretty, setPretty, busy, canSend, stale, openUtility, actions, search, setSearch, validation, headingId }: {
  result: RequestExecutionResult | null; tab: ResponseSection; setTab: (tab: ResponseSection) => void;
  pretty: boolean; setPretty: (pretty: boolean) => void; busy: boolean; canSend: boolean; stale: boolean;
  openUtility?: (tab: UtilityTab) => void; actions?: ReactNode; search: string; setSearch: (value: string) => void;
  validation?: string; headingId?: string;
}) {
  const group = useId();
  const openAssistant = useAssistantEntry();
  const agent = useAgent();
  const [find, setFind] = useState(false);
  const response = result?.kind === "response" ? result : undefined;
  const presentation = useMemo(() => response ? responsePresentation(response) : undefined, [response]);
  const { json = false, prettyBody = "", rawBody = "", headersText = "", bytes = 0 } = presentation ?? {};
  const capture = response?.capture;
  const failure = result && result.kind !== "response" && result.failure ? failureLabels[result.failure] : result && result.kind !== "response" ? errorLabels[result.kind] : undefined;
  const contentType = response?.headers.find(([name]) => name.toLowerCase() === "content-type")?.[1];
  const media = capture?.mediaType || contentType?.split(";", 1)[0].toLowerCase() || "";
  const html = media === "text/html" || media === "application/xhtml+xml";
  const markup = html || (/xml$/.test(media) && media !== "image/svg+xml");
  const raster = capture?.raster === "sandbox-pixel";
  const canPreview = (html || raster) && capture?.complete !== false;
  const canCopy = !capture?.binary && capture?.complete !== false;
  const view = tab === "preview" && !canPreview ? "body" : tab;
  const cookies = response?.cookies ?? [];
  const cookieText = cookies.map(({ name, attributes }) => `${name}=[redacted]${attributes.length ? "; " + attributes.join("; ") : ""}`).join("\n");
  const body = view === "headers" ? headersText : view === "cookies" ? cookieText : view === "raw" || !pretty ? rawBody : prettyBody;
  const matches = search.trim() && find ? body.toLowerCase().split(search.trim().toLowerCase()).length - 1 : 0;
  const headerCount = response?.headers.length ?? 0;
  const tabs: readonly (readonly [ResponseSection, string])[] = [
    ["body", "Body"], ["headers", headerCount ? `Headers · ${headerCount}` : "Headers"], ["cookies", "Cookies"], ["raw", "Raw"],
    ...(canPreview ? [["preview", "Preview"] as const] : []), ["diagnostics", "Details"],
  ];
  return <section className="dp-response-panel" aria-label="Response editor" aria-busy={busy}>
    <div className="dp-response-top">
      <div className="dp-response-title"><Radio size={15} /><strong id={headingId} tabIndex={-1}>Response</strong></div>
      {response && <div className="dp-response-meta" role="status" aria-label="Response metadata">
        {agent?.local && !stale && <span title={agent.device?.name}>Local Agent</span>}
        <span className="dp-status" data-tone={response.statusCode < 400 ? "positive" : response.statusCode < 500 ? "warning" : "negative"}><i className="dp-dot" />HTTP {response.statusCode}</span>
        <span><Clock3 size={13} />{response.durationMs.toFixed(1)} ms</span>
        <span title={capture ? "Response body bytes read before redaction, after transfer decoding" : "Redacted capture size"}><Database size={13} />{capture?.bytes ?? bytes} B{capture?.complete === false ? "+" : ""}</span>
      </div>}
      {actions}
    </div>
    <div className="dp-tab-line dp-response-tabs">
      <Tabs label="Response views" group={group} value={view} items={tabs} onChange={setTab} />
      {(openUtility || openAssistant && result) && <ActionMenu label="Response tools" actions={[
        ...(openUtility ? [{ label: "Open utility panel", run: () => openUtility("tests") }] : []),
        ...(openAssistant && result ? [{ label: response && response.statusCode < 400 ? "Explain response" : "Diagnose error", run: () => openAssistant({
          prompt: (response && response.statusCode < 400 ? "Explain this HTTP response and suggest useful checks." : "Diagnose this request failure using the available evidence.") + (stale ? " This is an earlier execution." : ""),
          attachments: [{ kind: response ? "response" : "failure", value: result }],
        }) }] : []),
      ]} />}
    </div>
    {busy && <div className="dp-result-notice" role="status">{response ? "Waiting for the API… Showing the previous response." : "Waiting for the API…"}</div>}
    {stale && <div className="dp-result-notice text-warning" role="status">Request configuration changed. This response may be outdated.</div>}
    <div role="tabpanel" aria-labelledby={`${group}-tab-${view}`} id={`${group}-panel-${view}`} className="dp-response-content">
      {view === "diagnostics" ? <div className="dp-response-scroll dp-diagnostics">
        <dl className="dp-metadata">
          <div><dt>Status</dt><dd>{busy ? "Running" : response ? "Response received" : failure ?? "Idle"}</dd></div>
          {result && <div><dt>Total duration</dt><dd>{result.durationMs.toFixed(1)} ms</dd></div>}
          {result?.kind !== "response" && result?.message && <div><dt>Diagnostic</dt><dd>{result.message}</dd></div>}
          {validation && <div><dt>Draft validation</dt><dd>{validation}</dd></div>}
          {response && <><div><dt>HTTP status</dt><dd>{response.statusCode}</dd></div><div><dt>Content type</dt><dd>{contentType ?? (media || "Unavailable")}</dd></div></>}
          {result?.requestBytes !== undefined && <div><dt>Request body bytes</dt><dd>{result.requestBytes}</dd></div>}
          {capture && <div><dt>Response body bytes read</dt><dd>{capture.bytes}{capture.complete ? "" : " (capture limit reached)"}</dd></div>}
          {capture?.wireBytes !== undefined && <div><dt>Encoded response bytes</dt><dd>{capture.wireBytes}</dd></div>}
        </dl>
        {response?.redirects?.length ? <details open><summary>Redirects ({response.redirects.length})</summary>
          <dl className="dp-metadata">{response.redirects.map((hop, index) => <div key={index}><dt>HTTP {hop.status}</dt>
            <dd>{hop.from}{hop.to && <> → {hop.to}</>}<small className="block text-secondary">{hop.followed ? "Followed" : hop.reason}</small></dd></div>)}</dl>
        </details> : null}
        {result?.executed && <details><summary>{busy ? "Previous executed configuration" : "Executed configuration"} · redacted</summary><InspectionDetails inspection={result.executed} /></details>}
      </div> : <>
        {!result && !busy && <Blank title="No response yet" action={canSend && <Button form="studio-send-request" type="submit">Send request</Button>}>Send the current request to inspect its status, content and execution details.</Blank>}
        {!busy && result && result.kind !== "response" && <div className="dp-blank" role="alert"><AlertCircle size={21} className={result.kind === "cancelled" ? "text-secondary" : "text-negative"} />
          <strong>{failure}</strong><p>{result.message}</p>{result.durationMs > 0 && <p>{result.durationMs.toFixed(1)} ms</p>}
          {canSend && <Button form="studio-send-request" type="submit">Retry</Button>}
        </div>}
        {response && <>
          <div className="dp-viewer-bar">
            <div><FileJson size={14} />{view === "headers" ? "HTTP headers" : view === "cookies" ? "Set-Cookie" : view === "preview" ? "Preview"
              : capture?.binary ? "Binary" : json ? view === "raw" || !pretty ? "Compact JSON" : "JSON" : markup ? html ? "HTML source" : "XML source" : "Text"}</div>
            <div>
              {view === "body" && json && canCopy && <Button variant="quiet" onClick={() => setPretty(!pretty)}>{pretty ? "Compact" : "Format"}</Button>}
              {view !== "preview" && body && <Button variant="quiet" onClick={() => setFind(!find)} aria-expanded={find}>Find</Button>}
              {view !== "preview" && <CopyButton text={body} label="Copy response" disabled={!body} />}
              <Button variant="quiet" disabled={!raster && (!canCopy || !rawBody)} onClick={() => download(rawBody, raster ? "response.png" : json ? "response.json" : markup ? `response.${html ? "html" : "xml"}.txt` : "response.txt", raster)}><Download size={13} />Download</Button>
            </div>
          </div>
          {find && view !== "preview" && <div className="dp-viewer-bar">
            <SearchField label="Find in response" value={search} onChange={(value) => setSearch(value.slice(0, 128))} />
            <span role="status">{search ? `${matches} matches` : "Enter text to highlight"}</span>
          </div>}
          {view === "preview" ? <div className="dp-response-scroll dp-safe-preview">
            {raster ? <div>
              {/* eslint-disable-next-line @next/next/no-img-element -- This is a fixed inline raster with no network source. */}
              <img src={`data:image/png;base64,${sandboxPixel}`} alt="Verified sandbox raster sample" /><p>Verified sandbox PNG · 1 × 1</p>
            </div>
              : rawBody.length <= MAX_HTML_PREVIEW ? <iframe title="Isolated HTML response preview" sandbox="" referrerPolicy="no-referrer" srcDoc={safeHtmlDocument(rawBody)} />
              : <Blank title="HTML preview is too large">Inspect the redacted source or download it as text.</Blank>}
          </div> : view === "headers" && !(find && search) ? (response.headers.length
            ? <div className="dp-response-scroll"><HttpFields title="Response headers" rows={response.headers} /></div>
            : <Blank title="No response headers">{capture?.withheld ? "Headers are withheld for file-bearing requests." : "The response did not include headers."}</Blank>)
            : view === "cookies" && !(find && search) ? (cookies.length
              ? <div className="dp-response-scroll"><HttpFields title="Response cookies" rows={cookies.map(({ name, attributes }) => [name, ["Value redacted", ...attributes].join(" · ")])} /></div>
              : <Blank title="No response cookies">No cookie metadata is available for this capture.</Blank>)
            : capture?.complete === false ? <Blank title="Response exceeds the capture limit">The body crossed 256 KiB. Status and headers are available in Details.</Blank>
            : capture?.binary ? <Blank title={capture.withheld ? "Upload response withheld" : "Binary response"}>
              {raster ? "Open Preview or download the verified raster fixture." : "Content is withheld where safe redaction cannot be guaranteed. See Details for the measured size."}
            </Blank>
            : !body ? <Blank title="Empty response body">The response body is empty.</Blank>
            : <div className="dp-response-scroll dp-numbered">
              <pre aria-hidden="true" className="dp-line-numbers">{body.split("\n").map((_, index) => index + 1).join("\n")}</pre>
              {find && search.trim() ? <pre className="studio-code" tabIndex={0} aria-label="Response search results"><SearchMatch text={body.slice(0, 16384)} query={search} />{body.slice(16384)}</pre>
                : markup && view === "body" ? <MarkupSource source={body} />
                : <CodeViewer text={body} json={view === "body" && pretty && json} label={view === "raw" ? "Raw response" : "Response body"} />}
            </div>}
        </>}
      </>}
    </div>
  </section>;
}
