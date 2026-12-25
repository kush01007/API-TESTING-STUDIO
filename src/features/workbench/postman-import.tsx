/** Purpose: Reviews and selectively imports local Postman exports in the Workbench. */

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileJson, Folder, Upload } from "lucide-react";
import { Button, LoadingState, Notice } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import type { EnvironmentSummary } from "@/features/workspace/environment-data";
import type { PostmanPreview, PostmanPreviewNode } from "@/lib/imports/postman-source";
import { ActionButton, Dialog } from "./controls";

type Project = { id: string; name: string; folders: { id: string; name: string }[] };
type Preview = { document: PostmanPreview; environments: EnvironmentSummary[]; secretsAvailable: boolean;
  destination?: { name: string; revision: string; names: string[] } };
type Result = { name?: string; requests?: number; folders?: number; imported?: number; skipped?: number; alreadyApplied?: boolean };

function nodeIds(nodes: readonly PostmanPreviewNode[]): string[] {
  return nodes.flatMap((node) => node.kind === "request" ? node.blocked ? [] : [node.id]
    : node.children.length ? nodeIds(node.children) : [node.id]);
}

function allNodes(nodes: readonly PostmanPreviewNode[]): PostmanPreviewNode[] {
  return nodes.flatMap((node) => node.kind === "folder" ? [node, ...allNodes(node.children)] : [node]);
}

function Tree({ nodes, selected, closed, toggle, select }: { nodes: PostmanPreviewNode[]; selected: Set<string>; closed: Set<string>;
  toggle: (id: string) => void; select: (ids: string[], checked: boolean) => void }) {
  return <ul className="dp-postman-tree">{nodes.map((node) => {
    const folder = node.kind === "folder";
    const ids = nodeIds([node]);
    const count = ids.filter((id) => selected.has(id)).length;
    const expanded = !closed.has(node.id);
    return <li key={node.id}>
      <div className="dp-postman-node">
        {folder ? <Button variant="quiet" aria-label={(expanded ? "Collapse " : "Expand ") + node.name} aria-expanded={expanded}
          disabled={!node.children.length} onClick={() => toggle(node.id)}>{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</Button> : <span />}
        <input type="checkbox" aria-label={"Select " + node.name} checked={count > 0 && count === ids.length} disabled={!ids.length}
          ref={(input) => { if (input) input.indeterminate = count > 0 && count < ids.length; }}
          onChange={(event) => select(ids, event.target.checked)} />
        {folder ? <Folder size={14} /> : node.method ? <code className="studio-method" data-method={node.method}>{node.method}</code> : <FileJson size={14} />}
        <details>
          <summary><strong>{node.name}</strong>{!folder && node.target && <code className="dp-postman-target">{node.target}</code>}
            {(!folder && node.blocked || node.warnings.length > 0) && <small className="text-warning">{!folder && node.blocked ? "Blocked" : "Review"}</small>}</summary>
          {!folder && !node.blocked && <p>Body: {node.body ?? "none"} · Auth: {node.auth ?? "none"}</p>}
          {node.warnings.map((message) => <p key={message}>{message}</p>)}
          {!folder && node.references.length > 0 && <p>Unresolved references: {node.references.join(", ")}</p>}
          {folder && !node.children.length && <p>Empty folder</p>}
        </details>
      </div>
      {folder && expanded && <Tree nodes={node.children} {...{ selected, closed, toggle, select }} />}
    </li>;
  })}</ul>;
}

export function PostmanImport({ workspaceId, projectId, projects, readOnly, imported }: {
  workspaceId: string; projectId: string; projects: Project[]; readOnly: boolean; imported: (mode: "collection" | "variables", id: string) => void;
}) {
  const [project, setProject] = useState(projectId);
  const [folder, setFolder] = useState("container");
  const [environment, setEnvironment] = useState("");
  const [source, setSource] = useState("");
  const [file, setFile] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [selected, setSelected] = useState(new Set<string>());
  const [closed, setClosed] = useState(new Set<string>());
  const [mode, setMode] = useState<"collection" | "variables">("collection");
  const [replace, setReplace] = useState(false);
  const [storeSecrets, setStoreSecrets] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean; warnings?: string[] }>();
  const chooser = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController>(null);
  const retry = useRef<{ payload: string; id: string }>(null);
  useEffect(() => () => job.current?.abort(), []);

  const document = preview?.document;
  const nodes = document?.nodes ?? [];
  const flat = allNodes(nodes);
  const variables = document?.variables ?? [];
  const conflicts = new Set(preview?.destination?.names);
  const currentProject = projects.find(({ id }) => id === project);
  const eligible = mode === "collection" ? nodeIds(nodes) : variables.filter((entry) => !entry.blocked).map(({ id }) => id);
  const requests = flat.filter((entry) => entry.kind === "request");
  const selectedRequests = requests.filter(({ id }) => selected.has(id)).length;
  const selectedVariables = variables.filter((entry) => selected.has(entry.id) && (replace || !conflicts.has(entry.name))).length;
  const emptyContainer = document?.kind === "collection" && mode === "collection" && !nodes.length && folder === "container";
  const title = mode === "collection" ? "Import " + selectedRequests + (selectedRequests === 1 ? " request" : " requests")
    : "Import " + selectedVariables + (selectedVariables === 1 ? " variable" : " variables");
  const destination = mode === "collection" ? folder === "container" ? currentProject?.name + " / " + document?.name
    : currentProject?.name + (folder === "root" ? " (root)" : " / " + currentProject?.folders.find(({ id }) => id === folder)?.name)
    : preview?.destination?.name ?? document?.name;

  function defaultSelection(data: PostmanPreview, next: typeof mode) {
    setSelected(new Set(next === "collection" ? nodeIds(data.nodes) : data.variables.filter(({ blocked }) => !blocked).map(({ id }) => id)));
  }

  function clear() {
    job.current?.abort(); job.current = null; retry.current = null;
    setSource(""); setFile(""); setPreview(undefined); setSelected(new Set()); setClosed(new Set());
    setFolder("container"); setEnvironment(""); setReplace(false); setStoreSecrets(false); setMessage(undefined); setPending("");
  }

  async function analyze(text: string, nextProject = project, target = environment, keepSelection = false) {
    if (job.current || !text.trim()) return;
    const controller = new AbortController();
    job.current = controller; setPending("Analyzing export"); setMessage(undefined);
    try {
      const data = await teamRequest<Preview>("import-postman", "POST", { action: "preview", source: text, projectId: nextProject, environmentId: target },
        controller.signal, workspaceId);
      if (controller.signal.aborted) return;
      setPreview(data);
      if (!keepSelection) {
        const next = data.document.kind === "environment" ? "variables" : "collection";
        setMode(next); defaultSelection(data.document, next);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setPreview(undefined);
        setMessage({ text: error instanceof Error ? error.message : "Could not analyze this export.", error: true });
      }
    } finally {
      if (job.current === controller) { job.current = null; setPending(""); }
    }
  }

  async function upload(input?: File) {
    if (!input || job.current) return;
    clear();
    if (!input.name.toLowerCase().endsWith(".json") || input.size > 256 * 1024) {
      setMessage({ text: "Choose a Postman .json export up to 256 KiB.", error: true }); return;
    }
    const read = new AbortController();
    job.current = read; setPending("Reading file");
    try {
      const text = await input.text();
      if (read.signal.aborted) return;
      job.current = null; setFile(input.name); setSource(text); await analyze(text, project, "");
    } catch {
      if (!read.signal.aborted) setMessage({ text: "Could not read this file. Choose it again.", error: true });
    } finally {
      if (job.current === read) { job.current = null; setPending(""); }
    }
  }

  function select(ids: string[], checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const id of ids) { if (checked) next.add(id); else next.delete(id); }
      return next;
    });
  }

  async function submit() {
    if (!document || !selected.size && !emptyContainer || readOnly || job.current) return;
    const controller = new AbortController();
    const fields = { mode, projectId: project, selected: [...selected].sort(), container: folder === "container",
      folderId: folder === "container" || folder === "root" ? null : folder,
      environmentId: environment, revision: preview?.destination?.revision, replace, storeSecrets };
    const payload = JSON.stringify(fields);
    const importId = retry.current?.payload === payload ? retry.current.id : crypto.randomUUID();
    retry.current = { payload, id: importId };
    job.current = controller; setConfirm(false); setPending("Importing"); setMessage(undefined);
    try {
      const reply = await teamRequest<Result>("import-postman", "POST", { action: "import", source, importId, ...fields }, controller.signal, workspaceId);
      if (controller.signal.aborted) return;
      imported(mode, project);
      const warnings = [...document.warnings, ...(mode === "collection"
        ? flat.flatMap((node) => nodeIds([node]).some((id) => selected.has(id)) ? node.warnings : [])
        : variables.flatMap((entry) => selected.has(entry.id) ? entry.warnings : []))];
      const text = reply.alreadyApplied ? "This import already completed."
        : mode === "collection" ? "Imported " + reply.requests + (reply.requests === 1 ? " request" : " requests") + " and " + reply.folders + (reply.folders === 1 ? " folder" : " folders") + (reply.name ? " into " + reply.name : "") + "."
          : "Imported " + reply.imported + " variables into " + reply.name + ". Skipped " + reply.skipped + " existing variables.";
      clear();
      setMessage({ text, error: false, warnings: [...new Set(warnings)] });
    } catch (error) {
      if (!controller.signal.aborted) setMessage({ text: error instanceof Error ? error.message : "Import failed. Your selection is still available.", error: true });
    } finally {
      if (job.current === controller) { job.current = null; setPending(""); }
    }
  }

  return <div className="dp-workpage dp-postman-page">
    <header className="dp-page-heading"><div className="dp-page-title"><FileJson size={20} /><div>
      <h1>Postman import</h1><p>Collection v2.0 or v2.1 and Environment JSON</p>
    </div></div></header>
    {message && <Notice tone={message.error ? "error" : "success"}>{message.text}</Notice>}
    {Boolean(message?.warnings?.length) && <details className="dp-postman-result-warnings"><summary>Import warnings</summary>
      <ul>{message?.warnings?.map((warning) => <li key={warning}>{warning}</li>)}</ul>
    </details>}
    {pending && <LoadingState>{pending}…</LoadingState>}
    <input ref={chooser} hidden type="file" aria-label="Postman export file" accept=".json,application/json" onChange={(event) => {
      const item = event.target.files?.[0]; event.target.value = ""; void upload(item);
    }} />
    {!document && <div className="dp-workpane dp-postman-source" onDragOver={(event) => { event.preventDefault(); }}
      onDrop={(event) => { event.preventDefault(); void upload(event.dataTransfer.files[0]); }}>
      <div className="dp-pane-toolbar"><Button disabled={Boolean(pending)} onClick={() => chooser.current?.click()}><Upload size={14} /> Choose JSON file</Button>
        <span className="dp-help-line">{file || "Or drop a .json file here"}</span></div>
      {!file && <label className="dp-field">Paste Postman JSON<textarea className="studio-control" value={source} maxLength={256 * 1024}
        disabled={Boolean(pending)} spellCheck={false} onChange={(event) => { retry.current = null; setSource(event.target.value); }} /></label>}
      <div className="dp-actions"><Button variant="primary" disabled={!source.trim() || Boolean(pending)} onClick={() => void analyze(source)}>Analyze JSON</Button>
        <Button disabled={!source && !file} onClick={clear}>Clear</Button></div>
    </div>}
    {document && <fieldset disabled={Boolean(pending)} className="dp-postman-review">
      <div className="dp-pane-toolbar dp-postman-summary">
        <strong>{document.name}</strong><span>{file || "Pasted JSON"} · {document.kind === "collection" ? "Collection v" + document.version : "Environment"}</span>
        <Button onClick={clear}>Clear source</Button><Button onClick={() => chooser.current?.click()}>Replace file</Button>
      </div>
      {document.warnings.map((warning) => <p key={warning} className="dp-help-line">{warning}</p>)}
      {document.kind === "collection" && variables.length > 0 && <div className="dp-actions">{(["collection", "variables"] as const).map((option) =>
        <Button key={option} aria-pressed={option === mode} onClick={() => { setMode(option); defaultSelection(document, option); }}>
          {option === "collection" ? "Collection tree" : "Collection variables"}</Button>)}</div>}
      <div className="dp-history-filters">
        <label className="dp-field">Project<select className="studio-control" value={project} onChange={(event) => {
          const value = event.target.value; setProject(value); setFolder("container"); setEnvironment(""); setReplace(false);
          void analyze(source, value, "", true);
        }}>{projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
        {mode === "collection" ? <label className="dp-field">Destination<select className="studio-control" value={folder} onChange={(event) => setFolder(event.target.value)}>
          <option value="container">New collection folder</option><option value="root">Project root</option>
          {currentProject?.folders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label> : <>
          <label className="dp-field">Destination environment<select className="studio-control" value={environment} onChange={(event) => {
            const target = event.target.value; setEnvironment(target); setReplace(false); void analyze(source, project, target, true);
          }}><option value="">Create environment</option>{preview?.environments.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select></label>
          {environment && <label className="dp-field">Existing variable names<select className="studio-control" value={replace ? "replace" : "skip"}
            onChange={(event) => setReplace(event.target.value === "replace")}><option value="skip">Skip existing</option><option value="replace">Replace selected conflicts</option></select></label>}
        </>}
      </div>
      <p className="dp-help-line">{destination} · {mode === "collection" ? "Conflicting names gain a numbered suffix." :
        environment ? "Matching names use the selected conflict policy." : "A conflicting environment name gains a numbered suffix."}</p>
      <div className="dp-pane-toolbar dp-postman-summary">
        {mode === "collection" && <span>{flat.length - requests.length} folders · {requests.length} requests · {selectedRequests} selected · {flat.filter(({ warnings }) => warnings.length).length} items to review</span>}
        <Button onClick={() => setSelected(new Set(eligible))}>Select all</Button><Button onClick={() => setSelected(new Set())}>Clear selection</Button>
        {mode === "collection" && <><Button onClick={() => setClosed(new Set())}>Expand all</Button><Button
          onClick={() => setClosed(new Set(flat.filter(({ kind }) => kind === "folder").map(({ id }) => id)))}>Collapse all</Button></>}
      </div>
      {mode === "collection" ? <div className="dp-workpane dp-postman-scroll">{nodes.length ? <Tree nodes={nodes} selected={selected} closed={closed} select={select}
        toggle={(id) => setClosed((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; })} />
        : <p className="dp-pane-body dp-help-line">This collection is empty. Choose New collection folder to keep it in Explorer.</p>}</div>
        : <><div className="dp-table-wrap dp-postman-scroll"><table className="dp-table"><thead><tr>
          <th>Select</th><th>Variable</th><th>Scope / type</th><th>Enabled</th><th>Value</th><th>Conflict</th>
        </tr></thead><tbody>{variables.map((entry) => <tr key={entry.id}>
          <td><input type="checkbox" aria-label={"Select " + entry.name} checked={selected.has(entry.id)} disabled={entry.blocked}
            onChange={(event) => select([entry.id], event.target.checked)} /></td>
          <td>{entry.name}{entry.warnings.map((warning) => <small className="block text-warning" key={warning}>{warning}</small>)}</td>
          <td>{document.kind} / {entry.type ?? "blocked"}</td><td>{entry.enabled ? "Enabled" : "Disabled"}</td>
          <td>{entry.blocked || entry.unset ? "Unset" : entry.configured ? entry.type === "secret" ? "Masked" : "Set" : "Blank"}</td>
          <td>{conflicts.has(entry.name) ? replace ? "Replace" : "Skip" : "New"}</td>
        </tr>)}</tbody></table></div>
        {variables.some(({ type, configured }) => type === "secret" && configured) && <label className="dp-postman-consent">
          <input type="checkbox" checked={storeSecrets} disabled={!preview?.secretsAvailable} onChange={(event) => setStoreSecrets(event.target.checked)} /> Store selected secret values encrypted
          <small>{preview?.secretsAvailable ? "Without consent, imported secret slots are unset." : "Encrypted storage is unavailable. Imported secret slots will be unset."}</small>
        </label>}</>}
      <div className="dp-actions"><ActionButton variant="primary" reason={readOnly ? "An editor role is required to import."
        : pending ? "Wait for the current operation." : !currentProject ? "Choose a project." : !(mode === "collection" ? selected.size || emptyContainer : selectedVariables) ? "Select items that can be imported." : undefined}
        onClick={() => setConfirm(true)}>{emptyContainer ? "Import empty collection" : mode === "collection" && !selectedRequests && selected.size ? "Import selected folders" : title}</ActionButton></div>
    </fieldset>}
    {confirm && <Dialog title={emptyContainer ? "Import empty collection" : mode === "collection" && !selectedRequests ? "Import selected folders" : title} close={() => setConfirm(false)} restoreFocus
      description={"Destination: " + destination + ". Only the selected eligible items will be imported."}>
      <div className="dp-dialog-actions"><Button onClick={() => setConfirm(false)}>Cancel</Button>
        <Button variant="primary" onClick={() => void submit()}>Confirm import</Button></div>
    </Dialog>}
  </div>;
}
