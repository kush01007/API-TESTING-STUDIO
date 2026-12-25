/** Purpose: Edits response expectations and pairs each row with its current execution evidence. */

import { useState } from "react";
import { Copy, ListTree, Trash2 } from "lucide-react";
import type { JsonValue } from "@/engine/types/request.types";
import type { TestResult } from "@/engine/types/result.types";
import { assertionDataTypes, assertionOptions, buildResponseAssertions, type AssertionDraft } from "@/features/playground/workspace-assertions";
import { ActionMenu, Button, Dropdown, ExecutionBadge } from "@/features/playground/workspace-controls";
import { RequestJsonEditor } from "./request-code-editor";
import { Dialog } from "./controls";

export function capturedPaths(body: JsonValue | undefined) {
  const paths: string[] = [];
  function visit(value: JsonValue, path: (string | number)[]) {
    if (paths.length >= 150 || path.length > 8) return;
    if (path.length) paths.push(JSON.stringify(path));
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (paths.length >= 150) break;
        visit(child, [...path, Array.isArray(value) ? Number(key) : key]);
      }
    }
  }
  if (body !== undefined) visit(body, []);
  return paths;
}

export function AssertionTable({ drafts, onChange, limit, disabled, body, result, error, actions }: {
  drafts: AssertionDraft[]; onChange: (rows: AssertionDraft[]) => void; limit: number; disabled?: boolean;
  body?: JsonValue; result?: TestResult; error?: string; actions?: React.ReactNode;
}) {
  const [schema, setSchema] = useState<AssertionDraft>();
  const paths = capturedPaths(body);
  const update = (id: string, change: Partial<AssertionDraft>) => onChange(drafts.map((row) => row.id === id ? { ...row, ...change } : row));
  const defaults = (type: AssertionDraft["type"]) => ({ type, path: "", value: type === "status" ? "200" : type === "schema" ? "{}" : "" });
  return <div className="dp-assertion-editor">
    <div className="dp-pane-toolbar">
      {disabled || drafts.length >= limit ? <Button disabled>Add assertion</Button> :
        <ActionMenu label="Add assertion" triggerText="Add assertion" actions={assertionOptions.map(({ value, label }) => ({
          label, run: () => {
            const row = { id: crypto.randomUUID(), ...defaults(value) };
            onChange([...drafts, row]);
            if (value === "schema") setSchema(row);
          },
        }))} />}
      {actions}
    </div>
    {!drafts.length ? <p className="text-secondary">Add an assertion to check the response status, body, schema or timing.</p> :
      <div className="dp-table-wrap"><table className="dp-table dp-assertion-table" aria-label="Response assertions">
        <thead><tr><th>Assertion</th><th>Field path</th><th>Expected</th><th>Actual</th><th>Result</th><th>Actions</th></tr></thead>
        <tbody>{drafts.map((row, index) => {
          const number = index + 1;
          const evidence = result?.assertionResults[index];
          const hasPath = ["body", "type", "required-field"].includes(row.type);
          const change = (value: string) => update(row.id, { value });
          let problem = "";
          try { buildResponseAssertions([row]); } catch (cause) { problem = (cause as Error).message.replace(/^Assertion 1\. /, ""); }
          return <tr key={row.id}>
            <td><Dropdown label={"Assertion " + number + " type"} options={assertionOptions} disabled={disabled} value={row.type} onChange={(type) => update(row.id, defaults(type))} /></td>
            <td>{hasPath ? <div className="flex items-center gap-1">
              <input className="studio-control min-w-0 w-full font-mono" aria-label={"Field path " + number} placeholder={row.type === "required-field" ? '["id"]' : "Whole body"}
                value={row.path} disabled={disabled} spellCheck={false} onChange={(event) => update(row.id, { path: event.target.value })} />
              {paths.length > 0 && !disabled && <ActionMenu label={"Choose captured field " + number} actions={paths.map((path) => ({
                label: path, run: () => update(row.id, { path }),
              }))} />}
            </div> : "—"}</td>
            <td>{row.type === "schema" ? <Button disabled={disabled} onClick={() => setSchema(row)}>Edit schema</Button>
              : row.type === "required-field" ? "Present"
              : row.type === "type" ? <Dropdown label={"Expected type " + number} options={assertionDataTypes} value={row.value} disabled={disabled} onChange={change} />
              : <input className="studio-control w-full font-mono" aria-label={"Expected value " + number} type={row.type === "body" ? "text" : "number"}
                placeholder={row.type === "body" ? "JSON value" : row.type === "status" ? "200" : "ms"} disabled={disabled} value={row.value} onChange={(event) => change(event.target.value)} />}
              {problem && <small className="block text-negative wrap-anywhere">{problem}</small>}</td>
            <td><code className="wrap-anywhere">{evidence ? JSON.stringify(evidence.actual) ?? "Missing" : "—"}</code></td>
            <td>{evidence ? <ExecutionBadge status={evidence.passed ? "PASS" : "FAIL"} /> : error || result?.status === "ERROR" ? <ExecutionBadge status="ERROR" /> : "Not run"}</td>
            <td><div className="flex gap-1">
              <Button variant="quiet" title="Duplicate assertion" aria-label={"Duplicate assertion " + number} disabled={disabled || drafts.length >= limit}
                onClick={() => onChange([...drafts.slice(0, number), { ...row, id: crypto.randomUUID() }, ...drafts.slice(number)])}><Copy size={14} /></Button>
              <Button variant="quiet" title="Delete assertion" aria-label={"Delete assertion " + number} disabled={disabled}
                onClick={() => onChange(drafts.filter(({ id }) => id !== row.id))}><Trash2 size={14} /></Button>
            </div></td>
          </tr>;
        })}</tbody>
      </table></div>}
    {schema && <Dialog title="JSON Schema" className="dp-schema-drawer" icon={<ListTree size={16} />} close={() => setSchema(undefined)} restoreFocus>
      <RequestJsonEditor className="min-h-48 flex-1 overflow-auto" label="JSON Schema (draft-07)" value={schema.value} onChange={(value) => setSchema({ ...schema, value })} />
      <div className="dp-dialog-actions"><Button onClick={() => setSchema(undefined)}>Cancel</Button>
        <Button variant="primary" onClick={() => { update(schema.id, { value: schema.value }); setSchema(undefined); }}>Apply schema</Button></div>
    </Dialog>}
  </div>;
}
