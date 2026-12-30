/** Purpose: Opens project contracts from existing tools and displays retained validation outcomes. */

import { createContext, useContext, useEffect, useState } from "react";
import type { ContractDraft } from "./contract-import";
import { Button, Notice, ResultDetails } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import type { Issue } from "@/engine/contracts/model";

export type ContractEntry = { id?: string; request?: string; draft?: ContractDraft; version?: number; projectId?: string };
export const ContractsContext = createContext<((entry: ContractEntry) => void) | undefined>(undefined);

export function ContractButton({ request, draft }: { request?: string; draft?: ContractDraft }) {
  const open = useContext(ContractsContext);
  return open ? <Button variant="quiet" onClick={() => open({ request, draft })}>{draft ? "Use as contract" : "Contracts"}</Button> : null;
}

type Row = { status: string; position: number; operation: string; issues: Issue[]; version: { number: number; label: string; contract: { id: string; name: string } } };
export function ContractEvidence({ workspaceId, projectId, run, position }: {
  workspaceId?: string; projectId?: string; run?: string; position?: number;
}) {
  const open = useContext(ContractsContext);
  const [reply, setReply] = useState<{ key: string; rows: Row[]; error?: boolean }>();
  const [retry, setRetry] = useState(0);
  const key = [workspaceId, projectId, run].join("/");
  const enabled = !!open;
  useEffect(() => {
    if (!run || !workspaceId || !projectId || !enabled) return;
    const controller = new AbortController();
    teamRequest<Row[]>("contracts?project=" + projectId + "&run=" + run, "GET", undefined, controller.signal, workspaceId)
      .then((rows) => { if (!controller.signal.aborted) setReply({ key, rows }); })
      .catch(() => { if (!controller.signal.aborted) setReply({ key, rows: [], error: true }); });
    return () => controller.abort();
  }, [key, run, workspaceId, projectId, enabled, retry]);
  if (!run || reply?.key !== key) return null;
  if (reply.error) return <Notice tone="error" action={<Button onClick={() => setRetry(retry + 1)}>Retry</Button>}>Contract results unavailable.</Notice>;
  const rows = reply.rows.filter((item) => position === undefined || item.position === position);
  if (!rows.length) return null;
  return <div className="dp-contract-stack">{rows.map((row, i) => <ResultDetails key={i} label={row.version.contract.name + " · " + row.version.label + " · " + row.status}>
    <p>{row.operation}</p>
    {row.issues.map((issue, index) => <p key={index}>{issue.path} · {issue.message}</p>)}
    <Button onClick={() => open?.({ id: row.version.contract.id, version: row.version.number, projectId })}>Open contract</Button>
  </ResultDetails>)}</div>;
}
