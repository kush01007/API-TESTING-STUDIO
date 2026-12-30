/** Purpose: Displays deterministic findings, historical comparisons and optional Studio AI actions. */

import { useEffect, useState } from "react";
import type { Diagnosis } from "@/engine/coverage/diagnosis";
import { Button, ExecutionBadge, LoadingState, Notice, ResultDetails, StatusBadge } from "@/features/playground/workspace-controls";
import { historySource, type HistoryDetail } from "@/features/workspace/history-data";
import { teamRequest } from "@/features/workspace/team-client";
import type { RunDiagnosis } from "@/services/coverage";
import { AssistantAction } from "./assistant-entry";
import { ContractEvidence } from "./contract-entry";

const display = (value: unknown) => value === undefined ? "Unavailable" : JSON.stringify(value, null, 2).slice(0, 2000);

export function Finding({ finding }: { finding: Diagnosis }) {
  return <section className="dp-diagnosis">
    <h3>{finding.category}</h3>
    <p>{finding.observation}</p>
    {(finding.expected !== undefined || finding.actual !== undefined) && <dl className="dp-metadata">
      {finding.assertion && <div><dt>Check</dt><dd>{finding.assertion} {finding.path}</dd></div>}
      {finding.expected !== undefined && <div><dt>Expected</dt><dd><pre>{display(finding.expected)}</pre></dd></div>}
      <div><dt>Actual</dt><dd><pre>{display(finding.actual)}</pre></dd></div>
    </dl>}
    <p className="text-secondary">{finding.possibleCause ?? "The underlying cause is unknown."}</p>
    <p>{finding.next}</p>
  </section>;
}

export function DiagnosisView({ run, workspaceId, openRequest, openRun, rerun, openDefinition, openEnvironment }: {
  run: HistoryDetail; workspaceId: string; openRequest: () => void; openRun: (id: string) => void; rerun?: () => void;
  openDefinition?: () => void; openEnvironment?: () => void;
}) {
  const [data, setData] = useState<RunDiagnosis>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<RunDiagnosis>("coverage?project=" + run.projectId + "&run=" + run.id, "GET", undefined, controller.signal, workspaceId)
      .then((value) => { if (!controller.signal.aborted) setData(value); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Diagnosis unavailable."); });
    return () => controller.abort();
  }, [run.id, run.projectId, workspaceId, retry]);
  if (error) return <Notice tone="error" action={<Button onClick={() => { setError(""); setRetry(retry + 1); }}>Retry</Button>}>{error}</Notice>;
  if (!data) return <LoadingState>Reading retained evidence…</LoadingState>;
  const first = data.cases[0];
  const previous = data.groups.find((group) => (group.latest.position ?? -1) === first?.position)?.prior;
  const caseId = first && first.position >= 0 ? "position:" + first.position : undefined;
  return <div className="dp-diagnosis">
    <ContractEvidence workspaceId={workspaceId} projectId={run.projectId} run={run.id} />
    <div className="dp-actions">
      {run.request && <Button onClick={openRequest}>Open request</Button>}
      {openDefinition && <Button onClick={openDefinition}>Open {run.workflow ? "workflow" : "suite"}</Button>}
      {openEnvironment && <Button onClick={openEnvironment}>Open environments</Button>}
      {rerun && <Button onClick={rerun}>Rerun</Button>}
      <AssistantAction label="Analyze with AI" projectId={run.projectId}
        prompt="Explain the observed failure and suggest corrections. Separate possible causes from confirmed observations. Compare the earlier success when attached."
        attachments={() => [{ kind: "execution", id: run.id, name: first?.name ?? run.name, caseId },
          ...(previous ? [{ kind: "execution" as const, id: previous.id, name: "Previous success", caseId }] : []),
          ...(run.request ? [{ kind: "request" as const, id: run.request.id, name: run.request.name }] : [])]} />
    </div>
    <p className="text-secondary">{historySource(run.source)} · {run.environment ?? "No environment"} · AI suggestions require review.</p>
    {run.localDeviceName && run.evidence?.privateLocal && <Notice>Local response details are unavailable. Diagnosis uses the retained status, timings and contract verdicts.</Notice>}
    {data.cases.map(({ position, name, diagnosis }) => {
      const record = run.results.find((item) => item.position === position);
      const group = data.groups.find(({ latest }) => (latest.position ?? -1) === position);
      const response = record?.details?.response ?? run.evidence?.response;
      const rules = record?.details?.assertions ?? record?.details?.assertionResults;
      return <section key={position}>
        <strong>{name}</strong>
        <Finding finding={diagnosis} />
        <ResultDetails label="Supporting evidence">
          <p>HTTP {record?.httpStatus ?? run.httpStatus ?? "unavailable"} · {record?.durationMs ?? run.durationMs} ms</p>
          {rules?.filter((rule) => !rule.passed).map((rule, i) => <p key={i}>{rule.message}</p>)}
          {response && <pre>{display(response.body)}</pre>}
          {record?.details?.error?.messages?.map((message, i) => <p key={i}>{message}</p>)}
        </ResultDetails>
        {group && <div className="dp-actions"><span>{group.count} matching failures · last 90 days</span>
          {group.intermittent && <StatusBadge tone="warning">Suspected intermittent</StatusBadge>}
          {group.prior && <Button onClick={() => openRun(group.prior!.id)}>Previous pass · HTTP {group.prior.http} · {new Date(group.prior.date).toLocaleString()}</Button>}
          {group.recent.map((item, i) => <button key={i} title={new Date(item.date).toLocaleString()} onClick={() => openRun(item.id)}>
            <ExecutionBadge status={item.status as "PASS" | "FAIL" | "ERROR"} /></button>)}</div>}
        {!group?.prior && <p className="text-secondary">No comparable earlier pass in the retained sample.</p>}
      </section>;
    })}
  </div>;
}
