/** Purpose: Shows directional compatibility evidence, impact links and explicit baseline decisions. */

import { useState } from "react";
import type { ContractDetail } from "@/services/contracts";
import type { Change } from "@/engine/contracts/model";
import { Button, Notice, ResultDetails, StatusBadge } from "@/features/playground/workspace-controls";
import { SearchField } from "./controls";
import { AssistantAction } from "./assistant-entry";
import { CurrentHistoryResource } from "./history-view";

export type ContractActions = {
  update: (body: object) => void;
  open: (kind: string, id: string) => void;
  editable: boolean;
  busy: boolean;
};

export function Impacts({ data, operation, open }: { data: ContractDetail; operation?: string; open: ContractActions["open"] }) {
  const resources = data.resources.filter((item) => !operation || item.operation === operation);
  const [resource, setResource] = useState<{ kind: "suite" | "workflow" | "baseline"; link: { id: string; name: string } }>();
  return <div className="dp-contract-stack">
    {data.limited && <Notice>Showing a limited set of linked resources.</Notice>}
    {!resources.length && <p className="text-secondary">No matching resources in this project.</p>}
    {resources.slice(0, 100).map((item, index) => <div key={index} className="dp-contract-resource">
      <Button variant="quiet" onClick={() => {
        if (item.kind === "Suite" || item.kind === "Workflow" || item.kind === "Regression") {
          setResource({ kind: item.kind === "Suite" ? "suite" : item.kind === "Workflow" ? "workflow" : "baseline", link: item });
        } else open(item.kind, item.id);
      }}>{item.kind} · {item.name}</Button>
      <span className="text-secondary">{item.direct ? "Linked" : "Possible"} · {item.operation}</span>
    </div>)}
    {resources.length > 100 && <p>First 100 resources shown. Select an operation to narrow the list.</p>}
    {resource && <CurrentHistoryResource workspaceId={data.workspaceId} resource={{ ...resource, run: { projectId: data.projectId } }} close={() => setResource(undefined)} />}
  </div>;
}

function ChangeRow({ item, data, open }: { item: Change; data: ContractDetail; open: ContractActions["open"] }) {
  const display = (value: unknown) => value === undefined ? "Absent" : JSON.stringify(value, null, 2);
  return <details className="dp-contract-change">
    <summary><StatusBadge tone={item.severity === "Breaking" ? "negative" : item.severity === "Review" ? "warning" : "neutral"}>{item.severity}</StatusBadge>
      <strong>{item.operation}</strong> {item.path}</summary>
    <p>{item.reason} <span className="text-secondary">Rule · {item.rule}</span></p>
    <div className="dp-contract-diff">
      <div><strong>v{data.comparison.from}</strong><pre>{display(item.before)}</pre></div>
      <div><strong>v{data.comparison.to}</strong><pre>{display(item.after)}</pre></div>
    </div>
    <ResultDetails label="Affected resources"><Impacts data={data} operation={item.operation} open={open} /></ResultDetails>
  </details>;
}

export function ContractReview({ data, actions, compare }: {
  data: ContractDetail; actions: ContractActions; compare: (from: number, to: number) => void;
}) {
  const { comparison, contract } = data;
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("");
  const [page, setPage] = useState(0);
  const list = comparison.changes.filter((item) => (!severity || item.severity === severity) &&
    [item.operation, item.path, item.rule].join(" ").toLowerCase().includes(search.toLowerCase()));
  const versions = contract.versions.map((item) => <option key={item.id} value={item.number}>v{item.number} · {item.label}</option>);
  const selection = { from: comparison.from, to: comparison.to };
  const counts = ["Breaking", "Review", "Compatible", "Informational"].map((item) => item + " " + comparison.changes.filter((change) => change.severity === item).length);
  return <section className="dp-contract-stack">
    <div className="dp-pane-toolbar">
      <label className="dp-field">Old version<select className="studio-control" value={comparison.from} onChange={(event) => compare(+event.target.value, comparison.to)}>{versions}</select></label>
      <label className="dp-field">New version<select className="studio-control" value={comparison.to} onChange={(event) => compare(comparison.from, +event.target.value)}>{versions}</select></label>
      {contract.baseline && <Button onClick={() => compare(contract.baseline!, contract.versions[0].number)}>Baseline vs latest</Button>}
    </div>
    <div className="dp-pane-toolbar"><strong>{counts.join(" · ")}</strong>
      {comparison.acknowledged && <StatusBadge tone="positive">Acknowledged</StatusBadge>}
      {actions.editable && comparison.from !== comparison.to && !comparison.acknowledged && <Button disabled={actions.busy}
        onClick={() => actions.update({ action: "review", ...selection })}>Acknowledge changes</Button>}
      {actions.editable && contract.baseline !== comparison.to && <Button variant="primary"
        disabled={actions.busy || !!contract.baseline && comparison.from !== contract.baseline || !!comparison.breaking && !comparison.acknowledged}
        onClick={() => actions.update({ action: "approve", ...selection })}>Approve baseline v{comparison.to}</Button>}
      {comparison.changes.length > 0 && <AssistantAction label="Explain changes with AI"
        prompt={"Explain likely downstream effects and suggest tests for this reviewed comparison. Treat these results as observations. " +
          counts.join(", ") + ". Rules: " + [...new Set(comparison.changes.map((item) => item.rule))].slice(0, 12).join(", ")}
        attachments={() => []} />}
    </div>
    {comparison.breaking > 0 && !comparison.acknowledged && <Notice>Acknowledge breaking changes before promoting the new baseline.</Notice>}
    {contract.baseline && comparison.from !== contract.baseline && <p className="text-secondary">Select the approved baseline as the old version to promote a replacement.</p>}
    <div className="dp-pane-toolbar"><SearchField label="Search changes" value={search} onChange={(value) => { setPage(0); setSearch(value); }} />
      <select aria-label="Change severity" className="studio-control" value={severity} onChange={(e) => { setPage(0); setSeverity(e.target.value); }}>
        <option value="">All severities</option>{["Breaking", "Review", "Compatible", "Informational"].map((item) => <option key={item}>{item}</option>)}
      </select></div>
    {!list.length && <p className="text-secondary">{comparison.changes.length ? "No matching changes." : "No differences in the supported contract fields."}</p>}
    {list.slice(page * 30, page * 30 + 30).map((item, index) => <ChangeRow item={item} key={index} data={data} open={actions.open} />)}
    {list.length > 30 && <div className="dp-actions"><Button disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
      <Button disabled={(page + 1) * 30 >= list.length} onClick={() => setPage(page + 1)}>Next</Button></div>}
  </section>;
}
