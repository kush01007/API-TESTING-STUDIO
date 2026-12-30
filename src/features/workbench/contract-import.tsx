/** Purpose: Reviews a bounded OpenAPI import before creating an immutable version. */

import { useRef, useState } from "react";
import type { Change, Snapshot } from "@/engine/contracts/model";
import type { ContractCatalog } from "@/services/contracts";
import { Button, Notice, ResultDetails } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import { Dialog } from "./controls";
import { GithubSource } from "./github-source";

export type ContractDraft = { source: string; format: "json" | "yaml"; file?: string };
type Preview = { digest: string; snapshot: Snapshot; changes: Change[]; from?: number; revision?: string };
type Github = { repository: string; path: string; revision: string; branch: string };
export function ContractImport({ projectId, workspaceId, existing, draft, close, save }: {
  projectId: string; workspaceId: string; existing?: ContractCatalog[number]; draft?: ContractDraft;
  close: () => void; save: (id: string) => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [label, setLabel] = useState("");
  const [spec, setSpec] = useState<ContractDraft>(draft ?? { source: "", format: "json" });
  const [github, setGithub] = useState<Github>();
  const [repository, setRepository] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController>(null);
  function reset() { setPreview(undefined); setError(""); }
  function run(title: string, task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError(""); setBusy(title);
    void task(controller.signal).catch((e) => setError(e instanceof Error ? e.message : "Could not import this specification."))
      .finally(() => { setBusy(""); active.current = null; });
  }
  const scope = { projectId, contract: existing?.id, ...spec, github };
  return <Dialog title={existing ? "Import contract version" : "Import contract"} className="dp-contract-dialog" locked={!!busy} close={close} restoreFocus>
    <div className="dp-contract-stack">
      <fieldset disabled={!!busy} className="dp-contract-stack">
        <div className="dp-pane-toolbar">
          <label className="dp-field">Contract name<input className="studio-control" value={name} readOnly={!!existing} maxLength={100} onChange={(e) => setName(e.target.value)} /></label>
          <label className="dp-field">Version label<input className="studio-control" value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} /></label>
        </div>
        {!existing && <label className="dp-field">Description<input className="studio-control" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} /></label>}
        <div className="dp-pane-toolbar">
          <Button aria-pressed={!repository} onClick={() => { reset(); setRepository(false); setGithub(undefined); }}>Paste or upload</Button>
          <Button aria-pressed={repository} onClick={() => { reset(); setRepository(true); setGithub(undefined); }}>GitHub</Button>
          {!repository && <>
            <select aria-label="Contract format" className="studio-control" value={spec.format} onChange={(event) => { reset(); setSpec({ ...spec, format: event.target.value as "json" | "yaml" }); }}>
              <option value="json">JSON</option><option value="yaml">YAML</option>
            </select>
            <Button onClick={() => file.current?.click()}>Upload file</Button>
            <input ref={file} hidden type="file" accept=".json,.yaml,.yml" aria-label="Contract file" onChange={(e) => {
              const selected = e.target.files?.[0];
              e.target.value = "";
              if (!selected) return;
              reset();
              run("Reading specification…", async () => {
                if (selected.size > 128 * 1024) throw new Error("Choose a file up to 128 KiB.");
                setSpec({ source: await selected.text(), format: /\.ya?ml$/i.test(selected.name) ? "yaml" : "json", file: selected.name });
              });
            }} />
          </>}
        </div>
        {repository ? <GithubSource contract workspaceId={workspaceId} projectId={projectId} busy={!!busy} run={run}
          clear={() => { setGithub(undefined); reset(); }} load={([file], _, revision, selection) => {
            reset(); setGithub({ ...selection, revision });
            setSpec({ source: "", format: /\.json$/i.test(file.path) ? "json" : "yaml" });
          }} /> : <label className="dp-field">OpenAPI specification
          <textarea spellCheck={false} className="studio-control dp-contract-input" value={spec.source} onChange={(event) => {
            reset(); setSpec({ source: event.target.value, format: spec.format });
          }} /></label>}
        {github && <p>{github.path} · {github.revision.slice(0, 12)}</p>}
        <Button disabled={repository ? !github : !spec.source.trim()} onClick={() => run("Validating…", async (signal) => {
          reset(); setPreview(await teamRequest<Preview>("contracts", "POST", { ...scope, action: "preview" }, signal, workspaceId));
        })}>Validate specification</Button>
      </fieldset>
      {preview && <div className="dp-contract-stack">
        <strong>OpenAPI {preview.snapshot.dialect} · {preview.snapshot.operations.length} operations</strong>
        {preview.snapshot.warnings.map((message) => <Notice key={message}>{message}</Notice>)}
        {preview.snapshot.operations.filter((op) => op.unsupported.length).map((op) => <Notice key={op.key}>{op.key} · {op.unsupported.join(" ")}</Notice>)}
        <ResultDetails label="Operations">{preview.snapshot.operations.map((op) => <p key={op.key}>{op.key}</p>)}</ResultDetails>
        {preview.from && <ResultDetails label={"Changes from v" + preview.from + " · " + preview.changes.length}>
          {preview.changes.map((item, index) => <p key={index}>{item.severity} · {item.operation} · {item.path}</p>)}
        </ResultDetails>}
        <Button variant="primary" disabled={!!busy || !name.trim() || !label.trim()} onClick={() => run("Saving version…", async (signal) => {
          const result = await teamRequest<{ id: string }>("contracts", "POST", { ...scope, action: "import", name, label, description,
            revision: preview.revision, digest: preview.digest }, signal, workspaceId);
          save(result.id);
        })}>Save version</Button>
      </div>}
      {busy && <p role="status">{busy}</p>}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  </Dialog>;
}
