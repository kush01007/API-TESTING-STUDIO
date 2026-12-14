/** Purpose: Provides compact enabled request fields with masked credential values. */

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/features/playground/workspace-controls";
import { sensitiveName } from "@/features/workspace/workspace-data";

type Field = { key: string; value: string; id?: number; enabled?: boolean };

export function RequestFields<T extends Field>({ rows, onChange, kind, credentialName, create }: {
  rows: T[]; onChange: (rows: T[]) => void; kind: string; credentialName?: string; create: () => T;
}) {
  const update = (index: number, patch: Partial<Field>) =>
    onChange(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <div className="dp-pair-editor">
    {rows.length ? <div className="dp-table-wrap"><table className="dp-table dp-parameter-table">
      <thead><tr><th>On</th><th>Name</th><th>Value</th><th aria-label="Actions" /></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={row.id ?? index} data-disabled={row.enabled === false || undefined}>
        <td><input type="checkbox" aria-label={`Enable ${kind.toLowerCase()} ${index + 1}`} checked={row.enabled !== false}
          onChange={(event) => update(index, { enabled: event.target.checked ? undefined : false })} /></td>
        <td><input className="studio-control" aria-label={`${kind} ${index + 1} name`} value={row.key} spellCheck={false}
          onChange={(event) => update(index, { key: event.target.value })} /></td>
        <td><input className="studio-control" aria-label={`${kind} ${index + 1} value`} autoComplete="off" spellCheck={false}
          type={kind === "Cookie" || sensitiveName.test(row.key) || Boolean(credentialName && row.key.toLowerCase() === credentialName.toLowerCase()) ? "password" : "text"}
          value={row.value} onChange={(event) => update(index, { value: event.target.value })} /></td>
        <td><Button variant="quiet" aria-label={`Remove ${kind.toLowerCase()} ${index + 1}`}
          onClick={() => onChange(rows.filter((_, i) => i !== index))}><Trash2 size={14} /></Button></td>
      </tr>)}</tbody>
    </table></div> : <p className="text-xs text-secondary">No {kind.toLowerCase()} rows.</p>}
    <Button disabled={rows.length >= 100} title={rows.length >= 100 ? "100-row limit reached" : undefined}
      onClick={() => onChange([...rows, create()])}><Plus size={14} />Add {kind.toLowerCase()}</Button>
  </div>;
}
