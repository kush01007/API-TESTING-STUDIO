/** Purpose: Edits independent request body drafts and keeps selected files in the open tab. */

import { useEffect, useRef, useState } from "react";
import { FileJson, Plus, Trash2 } from "lucide-react";
import { MAX_UPLOAD_BYTES } from "@/engine/executor/requestPayload";
import { bodyModes, type AdvancedDraft, type FileSelection } from "@/features/workspace/advanced-draft";
import { sensitiveName } from "@/features/workspace/workspace-data";
import type { RequestDraft } from "@/features/playground/request-draft";
import { Button, Dropdown } from "@/features/playground/workspace-controls";
import { RequestJsonEditor, RequestSourceEditor } from "./request-code-editor";
import { RequestFields } from "./request-fields";
import type { RequestTab } from "./request-tabs";

function UploadPicker({ label, selection, change, disabled }: { label: string; selection?: FileSelection; change: (value: FileSelection) => void; disabled: boolean }) {
  const [status, setStatus] = useState("");
  const [reading, setReading] = useState(false);
  const job = useRef(0);
  const latestChange = useRef(change);
  useEffect(() => { latestChange.current = change; }, [change]);
  useEffect(() => {
    const token = job;
    return () => { token.current++; };
  }, []);

  async function select(file: File) {
    const sequence = ++job.current;
    if (file.size > MAX_UPLOAD_BYTES) { setReading(false); setStatus("Select a file no larger than 256 KiB."); return; }
    setStatus("");
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let content = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        content += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      if (job.current === sequence) latestChange.current({ selection: crypto.randomUUID(), file: {
        name: file.name.replace(/[\\/]/g, "_"), mediaType: file.type || "application/octet-stream", base64: btoa(content),
      } });
    } catch {
      if (job.current === sequence) setStatus("Could not read this file. Select it again.");
    } finally { if (job.current === sequence) setReading(false); }
  }

  return <div className="dp-file-picker">
    <label className="dp-field">{label}<input className="studio-control" type="file" disabled={disabled}
      onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void select(file); }} /></label>
    {selection?.file ? <div className="dp-pane-toolbar"><code className="wrap-anywhere">{selection.file.name}</code>
      <Button variant="quiet" disabled={disabled} onClick={() => { job.current++; setReading(false); setStatus(""); change({}); }}>Clear file</Button></div>
      : <small>Select or reselect a file before sending.</small>}
    {reading && <small role="status">Reading file…</small>}
    {status && <small className="dp-field-error" role="alert">{status}</small>}
  </div>;
}

export function RequestBodyEditor({ tab, update, readonly, bodyAllowed, error }: {
  tab: RequestTab; update: (patch: Partial<RequestDraft>) => void; readonly: boolean; bodyAllowed: boolean; error?: string;
}) {
  const { draft } = tab;
  const advanced = draft.advanced ?? {};
  const mode = advanced.mode ?? "json";
  const disabled = readonly || !bodyAllowed;
  const change = (patch: Partial<AdvancedDraft>) => update({ advanced: { ...advanced, ...patch } });
  const parts = advanced.multipart ?? [];
  return <>
    {!bodyAllowed && <div className="dp-body-unavailable">Body unavailable for {draft.method} requests. Your drafts are kept.</div>}
    <div className="dp-body-input" hidden={!bodyAllowed}>
      <div className="dp-format-line">
        <Dropdown label="Body format" value={mode} options={bodyModes} prefix={<FileJson size={14} />} disabled={disabled} onChange={(mode) => change({ mode })} />
        {(mode === "multipart" || mode === "binary") && <span>256 KiB total · Files stay in this tab</span>}
      </div>
      {error && <p className="dp-field-error px-3" role="alert">{error}</p>}
      {mode === "none" && <p className="dp-help-line px-3 py-2">Send without a body. Other formats keep their drafts.</p>}
      {mode === "json" && <RequestJsonEditor className="dp-json-request" label="JSON request body" value={draft.bodyText}
        onChange={(bodyText) => update({ bodyText })} disabled={disabled} sessionRef={tab.bodyEditorSessionRef} fill validateWhileEditing={false} />}
      {(mode === "text" || mode === "xml" || mode === "html") && <RequestSourceEditor key={mode} className="dp-json-request"
        mode={mode} label={mode === "text" ? "Raw request body" : `${mode.toUpperCase()} request body`} value={advanced.text?.[mode] ?? ""}
        onChange={(value) => change({ text: { ...advanced.text, [mode]: value } })} disabled={disabled}
        sessionRef={tab.sourceEditorSessions?.[mode]} fill />}
      {mode === "form" && <RequestFields kind="Form field" rows={advanced.form ?? []}
        onChange={(form) => change({ form })} create={() => ({ key: "", value: "" })} />}
      {mode === "binary" && <div className="dp-config-form">
        <UploadPicker label="Binary file" selection={advanced.binary} change={(binary) => change({ binary })} disabled={disabled} />
      </div>}
      {mode === "multipart" && <div className="dp-config-form dp-multipart-editor">
        {parts.map((part, index) => <div className="dp-multipart-row" key={index}>
          <input type="checkbox" aria-label={`Enable part ${index + 1}`} checked={part.enabled !== false}
            onChange={(event) => change({ multipart: parts.map((row, i) => i === index ? { ...row, enabled: event.target.checked } : row) })} />
          <input className="studio-control" aria-label={`Part ${index + 1} name`} value={part.key} placeholder="Name"
            onChange={(event) => change({ multipart: parts.map((row, i) => i === index ? { ...row, key: event.target.value } : row) })} />
          {"value" in part ? <input className="studio-control" aria-label={`Part ${index + 1} value`} value={part.value}
            type={sensitiveName.test(part.key) ? "password" : "text"} placeholder="Value"
            onChange={(event) => change({ multipart: parts.map((row, i) => i === index ? { ...row, value: event.target.value } : row) })} />
            : <UploadPicker label={`Part ${index + 1} file`} selection={part} disabled={disabled}
              change={(file) => change({ multipart: parts.map((row, i) => i === index ? { key: row.key, enabled: row.enabled, ...file } : row) })} />}
          <Button variant="quiet" aria-label={`Remove part ${index + 1}`} onClick={() => change({ multipart: parts.filter((_, i) => i !== index) })}><Trash2 size={14} /></Button>
        </div>)}
        <div className="dp-actions">
          <Button disabled={parts.length >= 100} onClick={() => change({ multipart: [...parts, { key: "", value: "" }] })}><Plus size={14} />Add text</Button>
          <Button disabled={parts.length >= 100} onClick={() => change({ multipart: [...parts, { key: "" }] })}><Plus size={14} />Add file</Button>
        </div>
      </div>}
    </div>
  </>;
}
