/** Purpose: Shows variable availability and copies template references without revealing values. */

import { useEffect, useRef, useState } from "react";
import { Copy, Plus } from "lucide-react";
import { validVariableTemplate, variableNames } from "@/engine/chaining/variableResolver";
import type { EnvironmentDetails } from "@/features/workspace/environment-data";
import { Button } from "@/features/playground/workspace-controls";

export function VariableReferences({ environment, runtime = [], templates, error, insert }: {
  environment?: EnvironmentDetails; runtime?: { name: string; available: boolean; sensitive?: boolean }[]; templates: string[];
  error?: string; insert?: (name: string, secret: boolean) => void;
}) {
  const [copied, setCopied] = useState("");
  const [copyError, setCopyError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const bindings = new Map<string, { source: string; status: string; secret: boolean; ready: boolean }>();
  for (const item of environment?.variables ?? []) bindings.set(item.name, {
    source: "Environment", secret: item.type === "secret",
    ready: item.enabled && (item.type === "text" || item.configured),
    status: !item.enabled ? "Disabled" : item.type === "text" ? "Enabled" : item.configured ? "Secret configured" : "Secret value required",
  });
  for (const item of runtime) bindings.set(item.name, { source: "Earlier step", secret: Boolean(item.sensitive),
    ready: item.available, status: item.available ? item.sensitive ? "Secret extracted" : "Extracted" : "Awaiting extraction" });
  const used = new Set(templates.flatMap(variableNames));
  for (const name of used) if (!bindings.has(name)) bindings.set(name, { source: "Request template", status: "Unresolved", ready: false, secret: false });

  async function copy(name: string) {
    try {
      await navigator.clipboard.writeText(`{{${name}}}`);
      if (timer.current) clearTimeout(timer.current);
      setCopyError("");
      setCopied(name);
      timer.current = setTimeout(() => setCopied(""), 1750);
    } catch { setCopyError("Could not copy the reference."); }
  }

  return <div className="min-w-0 space-y-2">
    {error && <p role="alert" className="text-negative">{error}</p>}
    {templates.some((template) => !validVariableTemplate(template)) && <p role="status" className="text-warning">Use complete references such as <code>{"{{baseUrl}}"}</code>.</p>}
    {bindings.size ? <div className="dp-table-wrap" tabIndex={0} role="region" aria-label="Variable references"><table className="dp-table">
      <thead><tr><th>Reference</th><th>Source</th><th>Status</th><th aria-label="Actions" /></tr></thead>
      <tbody>{[...bindings].map(([name, binding]) => <tr key={name}>
        <td><code>{`{{${name}}}`}</code>{used.has(name) && <small className="ml-2 text-secondary">Used</small>}</td>
        <td>{binding.source}</td><td className={used.has(name) && !binding.ready ? "text-warning" : "text-secondary"}>{binding.status}</td>
        <td><div className="dp-actions">
          <Button variant="quiet" aria-label={`Copy reference for ${name}`} onClick={() => void copy(name)}>{copied === name ? "Copied" : <Copy size={14} />}</Button>
          {insert && binding.source !== "Request template" && <Button variant="quiet" aria-label={`Insert reference for ${name}`} onClick={() => insert(name, binding.secret)}><Plus size={14} /></Button>}
        </div></td>
      </tr>)}</tbody>
    </table></div> : <p>No variables in this scope. Select an environment or enter a variable reference.</p>}
    <p className="dp-help-line">Earlier workflow extractions take precedence over environment bindings for later steps in the same run.</p>
    {copyError && <p role="alert" className="text-negative">{copyError}</p>}
    <span role="status" className="sr-only">{copied ? `Copied the reference for ${copied}.` : ""}</span>
  </div>;
}
