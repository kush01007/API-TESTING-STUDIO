/** Purpose: Reuses the response viewer and assertions display for saved execution evidence. */

import { useState } from "react";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { AssertionResults } from "@/features/playground/workspace-assertions";
import { CodeViewer } from "@/features/playground/workspace-code";
import { ExecutionBadge } from "@/features/playground/workspace-controls";
import type { HistoryDetail } from "@/features/workspace/history-data";
import { ResponsePanel } from "./response-panel";
import type { ResponseSection } from "./request-tabs";

function HistoricalResponse({ result }: { result: RequestExecutionResult }) {
  const [tab, setTab] = useState<ResponseSection>("body");
  const [pretty, setPretty] = useState(true);
  const [search, setSearch] = useState("");
  return <div className="dp-history-response"><ResponsePanel result={result} tab={tab} setTab={setTab}
    pretty={pretty} setPretty={setPretty} busy={false} canSend={false} stale={false} search={search} setSearch={setSearch} /></div>;
}

export function HistoryEvidence({ run }: { run: HistoryDetail }) {
  const evidence = run.evidence;
  const outcome = evidence?.execution ?? evidence?.response;
  return <>
    {evidence?.omitted && <p role="note" className="dp-help-line">{evidence.privateLocal ? "Local response synchronization was off." : "The capture exceeded the retained evidence limit."} Run metadata is available.</p>}
    {outcome && <HistoricalResponse result={outcome} />}
    {evidence?.request && !evidence.execution?.executed && <details>
      <summary>Redacted request</summary><CodeViewer json text={JSON.stringify(evidence.request, null, 2)} className="max-h-56" />
    </details>}
    {evidence?.baseline && <details><summary>Baseline response</summary><HistoricalResponse result={evidence.baseline} /></details>}
    {evidence?.result && <details open><summary>Comparison · {evidence.result.status}</summary>
      {evidence.result.differences.length ? <div className="dp-table-wrap"><table className="dp-table">
        <thead><tr><th>Path</th><th>Change</th><th>Severity</th><th>Baseline</th><th>Current</th></tr></thead>
        <tbody>{evidence.result.differences.map((difference, index) => <tr key={index}>
          <td><code>{difference.path}</code></td><td>{difference.category}</td><td>{difference.severity}</td>
          <td><code>{JSON.stringify(difference.previous) ?? "—"}</code></td>
          <td><code>{JSON.stringify(difference.current) ?? "—"}</code></td>
        </tr>)}</tbody>
      </table></div> : <p className="dp-help-line">No differences under the recorded comparison settings.</p>}
    </details>}
    {run.results.map((item, index) => {
      const { request, response, assertions, assertionResults, omitted, message, error, variables } = item.details ?? {};
      return <details key={item.id} open={run.results.length === 1}>
        <summary className="dp-history-evidence-line"><span>{index + 1}. {item.name}</span> <ExecutionBadge status={item.status} />
          <span className="dp-help-line">{item.httpStatus ? `HTTP ${item.httpStatus} · ` : ""}{item.durationMs.toFixed(1)} ms</span></summary>
        <div className="dp-history-evidence-content">
          {omitted && <p className="dp-help-line">The run exceeded the retained evidence limit for this result.</p>}
          {message && <p>{message}</p>}{error?.messages.length ? <p>{error.messages.join(" ")}</p> : null}
          {request && <details><summary>Redacted request</summary><CodeViewer json text={JSON.stringify(request, null, 2)} className="max-h-56" /></details>}
          {response && <details><summary>Captured response</summary><HistoricalResponse result={response} /></details>}
          {!!(assertionResults ?? assertions)?.length && <AssertionResults results={(assertionResults ?? assertions)!} />}
          {!!variables?.length && <details><summary>Workflow variables</summary><CodeViewer json text={JSON.stringify(variables, null, 2)} className="max-h-56" /></details>}
        </div>
      </details>;
    })}
  </>;
}
