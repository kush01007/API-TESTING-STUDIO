/** Purpose: Reviews and edits native cURL import drafts in the existing Import workspace. */

import { useRef, useState } from "react";
import type { Extension } from "@codemirror/state";
import { Button, Notice } from "@/features/playground/workspace-controls";
import { JsonEditor, parseJson } from "@/features/playground/workspace-code";
import { teamRequest } from "@/features/workspace/team-client";
import type { SavedDraft } from "@/features/workspace/workspace-data";

const shellLanguage: Extension = [];
export function CurlImport({ workspaceId, projectId, folders, readOnly, saved }: {
  workspaceId: string; projectId: string; folders: { id: string; name: string }[]; readOnly: boolean; saved: (id: string, folderId?: string) => void;
}) {
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState("");
  const [name, setName] = useState("Imported request");
  const [folder, setFolder] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const [pending, setPending] = useState(false);
  const [imported, setImported] = useState<string>();
  const lock = useRef(false);

  async function apply(action: "preview" | "save") {
    if (lock.current || readOnly) return;
    lock.current = true; setPending(true); setNote(undefined);
    try {
      if (action === "preview") {
        const result = await teamRequest<{ draft: SavedDraft; warnings: string[] }>("import-curl", "POST", { action, projectId, source }, undefined, workspaceId);
        setWarnings(result.warnings);
        setPreview(JSON.stringify(result.draft, null, 2));
        setImported(undefined);
        setSource("");
      } else {
        const result = await teamRequest<{ id: string }>("import-curl", "POST", { action, projectId, folderId: folder || null, name, draft: parseJson(preview) },
          undefined, workspaceId);
        setImported(result.id);
        setNote({ text: "Request saved to Explorer." });
      }
    } catch (error) { setNote({ text: error instanceof Error ? error.message : "Could not import the request.", error: true }); }
    finally { lock.current = false; setPending(false); }
  }
  return <div className="dp-page dp-workpage">
    <header className="dp-page-heading"><div><h1>Import cURL</h1><p>Paste a command and review the request before saving.</p></div></header>
    <div className="dp-pane-body dp-ci-stack">
      <JsonEditor label="cURL command" sourceLanguage={shellLanguage} value={source} onChange={(value) => {
        setSource(value); setPreview(""); setWarnings([]); setImported(undefined);
      }} compact validateWhileEditing={false} disabled={pending || readOnly} />
      <div className="dp-ci-actions"><Button variant="primary" disabled={!source.trim() || pending || readOnly} onClick={() => void apply("preview")}>Preview request</Button></div>
      {warnings.map((warning) => <Notice key={warning}>{warning}</Notice>)}
      {note && <Notice tone={note.error ? "error" : "success"}>{note.text}</Notice>}
      {preview && <><JsonEditor label="Editable request preview" value={preview} onChange={(value) => { setPreview(value); setImported(undefined); }} disabled={pending || readOnly} />
        <div className="dp-aligned-form"><label><span>Request name</span><input className="studio-control" value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label><span>Destination folder</span><select className="studio-control" value={folder} onChange={(event) => { setFolder(event.target.value); setImported(undefined); }}>
            <option value="">Project root</option>{folders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label></div>
        <div className="dp-ci-actions"><Button disabled={pending || readOnly || !name.trim() || Boolean(imported)} onClick={() => void apply("save")}>Save request</Button>
          {imported && <Button onClick={() => saved(imported, folder || undefined)}>Open in Testing</Button>}</div></>}
    </div>
  </div>;
}
