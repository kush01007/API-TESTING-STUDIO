/** Purpose: Inspects a captured, redacted response using body, header, and raw views. */

import { PanelRight, Radio, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { CodeViewer, CopyButton } from "./workspace-code";
import { Button, EmptyState, LoadingState, StatusBadge, Tabs, TabPanel } from "./workspace-controls";

const views = [["body", "Body"], ["headers", "Headers"], ["raw", "Raw"]] as const;
type ResponseView = (typeof views)[number][0];
const errors = { "invalid-request": "Invalid request", "network-error": "Network error", timeout: "Request timed out", cancelled: "Cancelled" };

export function WorkspaceResponse({ result, busy, canSend, workbench }: { result: RequestExecutionResult | null; busy: boolean; canSend: boolean; workbench?: { controls: ReactNode; stale: boolean; view: ResponseView; onView: (view: ResponseView) => void } }) {
  const [legacyView, setView] = useState<ResponseView>("body");
  const view = workbench?.view ?? legacyView;
  const response = result?.kind === "response" ? result : undefined;
  const json = response ? response.bodyFormat === "json" || typeof response.body !== "string" : false;
  const body = response ? json ? JSON.stringify(response.body, null, 2) : String(response.body) : "";
  const raw = response ? json ? JSON.stringify(response.body) : body : "";
  const headers = response?.headers.map(([name, value]) => `${name}: ${value}`).join("\n") ?? "";
  const copied = view === "headers" ? headers : view === "raw" ? raw : body;

  return <section className={workbench ? "dp-response-panel" : "flex h-full min-h-0 min-w-0 flex-col rounded-lg border border-line bg-panel"} aria-labelledby="response-heading" aria-busy={busy}>
    <div className={workbench ? "dp-response-top" : "flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2"}>
      <h2 id="response-heading" className="flex items-center gap-2 text-sm font-semibold"><PanelRight size={15} aria-hidden="true" className="text-muted" />Response</h2>
      {response && <div className="dp-response-meta flex flex-wrap items-center gap-2" role="status">
        <StatusBadge tone={response.statusCode >= 400 ? "negative" : response.statusCode >= 300 ? "warning" : "positive"}>HTTP {response.statusCode}</StatusBadge>
        <span className="font-mono text-xs text-secondary">{response.durationMs.toFixed(1)} ms</span>
      </div>}
      {workbench?.controls}
    </div>
    {workbench?.stale && <p role="status" className="dp-result-notice text-warning">The previous result may be outdated. Send the request again to refresh it.</p>}
    <div className={workbench ? "dp-tab-line dp-real-response-tabs justify-between pr-2" : "flex shrink-0 flex-wrap items-center justify-between border-b border-line pr-2"}>
      <Tabs label="Response views" group="response" value={view} items={views} onChange={workbench?.onView ?? setView} />
      <CopyButton text={copied} label="Copy response" disabled={!response || !copied} />
    </div>
    <div className={workbench ? "dp-real-response-content" : "contents"}>
    {busy && <EmptyState><LoadingState>Waiting for the sandbox response…</LoadingState></EmptyState>}
    {!result && !busy && <EmptyState icon={<Radio size={20} strokeWidth={1.5} aria-hidden="true" />} title="No response yet"
      action={canSend && <Button type="submit" form="studio-send-request">Send request</Button>}>
      {canSend ? "Send the current request to inspect its status, body and headers." : "Results will appear here when request execution is available."}
    </EmptyState>}
    {!busy && result && result.kind !== "response" && <div role="alert" className="m-3 flex gap-2 rounded-md border border-line bg-negative-bg p-3 text-negative">
      <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="min-w-0 wrap-anywhere"><strong>{errors[result.kind]}</strong><p>{result.message}</p>
        {result.durationMs > 0 && <p className="mt-1 font-mono text-xs">{result.durationMs.toFixed(1)} ms</p>}</div>
    </div>}
    {views.map(([id]) => <TabPanel key={id} group="response" id={id} active={view === id}
      className={response ? `lg:min-h-0 lg:flex-1 ${id === "headers" ? "overflow-auto overscroll-contain" : "lg:flex lg:flex-col"}` : undefined}>
      {!busy && response && id === "body" && (body === ""
        ? <EmptyState>The response body is empty.</EmptyState>
        : <CodeViewer text={body} json={json} label="Response body" className="min-h-48 rounded-none border-0 lg:min-h-0 lg:max-h-none lg:flex-1" />)}
      {!busy && response && id === "headers" && (response.headers.length ? <table className="w-full table-fixed border-collapse text-left font-mono text-xs">
        <thead className="text-secondary"><tr><th scope="col" className="w-2/5 p-2">Header</th><th scope="col" className="p-2">Value</th></tr></thead>
        <tbody>{response.headers.map(([name, value], index) => <tr key={`${name}-${index}`} className="border-t border-line wrap-anywhere">
          <th scope="row" className="p-2 font-medium">{name}</th><td className="p-2">{value}</td>
        </tr>)}</tbody>
      </table> : <EmptyState>The response has no headers.</EmptyState>)}
      {!busy && response && id === "raw" && (raw === "" ? <EmptyState>The response body is empty.</EmptyState> : <>
        {json && <p className="shrink-0 border-b border-line px-3 py-2 text-xs text-secondary">Compact JSON from the captured response.</p>}
        <CodeViewer text={raw} label="Raw response" className="min-h-48 rounded-none border-0 lg:min-h-0 lg:max-h-none lg:flex-1" />
      </>)}
    </TabPanel>)}
    </div>
  </section>;
}
