/** Purpose: Edits ordered request headers and query parameters. */

import { Plus, Trash2 } from "lucide-react";
import { sensitiveName } from "@/features/workspace/workspace-data";
import { Button } from "./workspace-controls";
import type { DraftRow } from "./request-draft";

export function KeyValueEditor({ label, rows, onChange, credentialName }: { credentialName?: string; label: string; rows: DraftRow[]; onChange: (rows: DraftRow[]) => void }) {
  function update(id: number, property: "key" | "value", value: string) {
    onChange(rows.map((row) => row.id === id ? { ...row, [property]: value } : row));
  }

  return (
    <div className="space-y-2 p-3">
      {rows.length > 0 && <div aria-hidden="true" className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_2rem] gap-2 text-xs font-medium text-secondary"><span>Name</span><span>Value</span></div>}
      {rows.length === 0 && <p className="py-2 text-secondary">No {label.toLowerCase()}s added.</p>}
      {rows.map((row, index) => (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_2rem] gap-2" key={row.id}>
          <input className="studio-control font-mono" aria-label={`${label} name ${index + 1}`} placeholder="Name" value={row.key} onChange={(event) => update(row.id, "key", event.target.value)} />
          <input className="studio-control font-mono" aria-label={`${label} value ${index + 1}`} type={sensitiveName.test(row.key) || (credentialName && row.key.toLowerCase() === credentialName.toLowerCase()) ? "password" : "text"} autoComplete="off" placeholder="Value" value={row.value} onChange={(event) => update(row.id, "value", event.target.value)} />
          <Button variant="quiet" title={`Remove ${label.toLowerCase()}`} aria-label={`Remove ${label.toLowerCase()} ${index + 1}`}
            className="px-0" onClick={() => onChange(rows.filter((item) => item.id !== row.id))}><Trash2 size={14} aria-hidden="true" /></Button>
        </div>
      ))}
      <Button onClick={() => onChange([...rows, { id: Math.max(-1, ...rows.map((row) => row.id)) + 1, key: "", value: "" }])}>
        <Plus size={14} aria-hidden="true" /> Add {label.toLowerCase()}
      </Button>
    </div>
  );
}

