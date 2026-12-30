/** Purpose: Lets editors select supported coverage gaps and review native cases before saving. */

import { useState } from "react";
import type { CoveredEndpoint, Registration } from "@/engine/coverage/coverage";
import { Button, Notice } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import type { Proposal } from "@/services/coverage-proposal";
import { Dialog } from "./controls";
import { SuiteEditor } from "./suite-editor";

export function CoverageReview({ row, workspaceId, projectId, close, saved, versionId }: {
  row: Pick<CoveredEndpoint, "requests" | "key" | "gaps" | "stale">; workspaceId: string; projectId: string; close: () => void; saved: (name: string) => void;
  versionId?: string;
}) {
  const [request, setRequest] = useState<Registration>(row.requests[0]);
  const [success, setSuccess] = useState(String(request.contract?.success ?? 200));
  const [invalid, setInvalid] = useState(String(request.contract?.invalid ?? ""));
  const [missing, setMissing] = useState("");
  const [selected, setSelected] = useState(() => row.gaps.filter((gap) => !gap.covered || row.stale).map((gap) => gap.label));
  const [proposal, setProposal] = useState<Proposal>();
  const [suite, setSuite] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const scope = { projectId, requestId: request.id, revision: request.revision, observedAt: request.contract?.observedAt };
  const target = proposal?.suites.find((item) => item.id === suite);
  async function preview() {
    if (pending) return;
    setError(""); setPending(true);
    try {
      setProposal(await teamRequest<Proposal>("coverage", "POST", { ...scope, action: "preview", success: Number(success),
        invalid: invalid ? Number(invalid) : null, missing: missing ? Number(missing) : null,
        ...(versionId ? { versionId, operation: row.key } : { gaps: selected }) }, undefined, workspaceId));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not prepare cases."); }
    finally { setPending(false); }
  }
  if (proposal) return <SuiteEditor name={target?.name ?? ""} initial={{ generation: null, cases: proposal.cases }}
    buildRequest={() => proposal.request} close={close} destination={<label className="dp-field">Save to
      <select className="studio-control" value={suite} onChange={(event) => setSuite(event.target.value)}>
        <option value="">New suite</option>{proposal.suites.map((item) => <option key={item.id} value={item.id}>Append to {item.name}</option>)}
      </select></label>} save={async (name, definition) => {
      const item = await teamRequest<{ name: string }>("coverage", "POST", { ...scope, action: "save", name,
        suiteId: target?.id, suiteRevision: target?.revision, cases: definition.cases }, undefined, workspaceId);
      saved(item.name);
    }} />;
  return <Dialog title={versionId ? "Generate contract tests" : "Generate missing tests"} close={close} locked={pending} restoreFocus>
    <form className="dp-coverage-review" onSubmit={(event) => { event.preventDefault(); void preview(); }}>
      <code>{row.key}</code>
      {row.requests.length > 1 && <label className="dp-field">Request<select className="studio-control" value={request.id}
        onChange={(event) => {
          const next = row.requests.find((item) => item.id === event.target.value)!;
          setRequest(next); setSuccess(String(next.contract?.success ?? 200)); setInvalid(String(next.contract?.invalid ?? "")); setMissing("");
        }}>{row.requests.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <div className="dp-pane-toolbar">
        <label className="dp-field">Success status<input className="studio-control" required type="number" min="200" max="299" value={success} onChange={(event) => setSuccess(event.target.value)} /></label>
        {(versionId || !!request.contract?.fields?.length) && <label className="dp-field">Invalid input status<input className="studio-control" type="number" min="400" max="499" placeholder="Optional" value={invalid} onChange={(event) => setInvalid(event.target.value)} /></label>}
        {request.auth && <label className="dp-field">Missing credentials<select className="studio-control" value={missing} onChange={(event) => setMissing(event.target.value)}>
          <option value="">Skip</option><option>401</option><option>403</option></select></label>}
      </div>
      <p className="text-secondary">Confirm expected statuses. Only supported cases with distinct inputs are proposed. Review before saving.</p>
      <div className="dp-coverage-gaps">{row.gaps.filter((gap) => !gap.covered || row.stale).map(({ label }) =>
        <label key={label} className="dp-check"><input type="checkbox" checked={selected.includes(label)}
          onChange={(event) => setSelected(event.target.checked ? [...selected, label] : selected.filter((value) => value !== label))} />{label}</label>)}</div>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="dp-actions"><Button onClick={close} disabled={pending}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={pending || !versionId && !selected.length}>{pending ? "Preparing…" : "Review tests"}</Button></div>
    </form>
  </Dialog>;
}
