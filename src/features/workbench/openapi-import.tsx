/**
 * Purpose: Uploads OpenAPI files and lets the user review and apply an imported operation.
 */

"use client";

import { studioJsonHeaders } from "@/features/account/account-client";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, FileUp, Plus, ScanLine } from "lucide-react";
import type { ImportedOperation } from "@/lib/imports/openApiMapping";
import { HTTP_METHODS, SANDBOX_ORIGIN } from "@/features/playground/playground-config";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { professionalEditorExtensions, RequestJsonEditor } from "./request-code-editor";
import { Annotation, Transaction } from "@codemirror/state";
import { yaml } from "@codemirror/lang-yaml";
import { Blank } from "./controls";
import { Button, Dropdown, LoadingState, MethodTag, Notice } from "@/features/playground/workspace-controls";

export function importedRequestValues(operation: ImportedOperation, server: string) {
  let path = operation.path;
  const queries: { key: string; value: string }[] = [];
  const headers: { key: string; value: string }[] = [];
  for (const parameter of operation.parameters) {
    if (parameter.value === undefined) continue;
    if (parameter.location === "path") path = path.replaceAll(`{${parameter.name}}`, encodeURIComponent(parameter.value));
    if (parameter.location === "query") queries.push({ key: parameter.name, value: parameter.value });
    if (parameter.location === "header") headers.push({ key: parameter.name, value: parameter.value });
  }

  let url = server.replace(/\/$/, "") + path;
  try {
    const base = new URL(server);
    if (base.protocol === "http:" || base.protocol === "https:") {
      base.pathname = base.pathname.replace(/\/$/, "") + path;
      url = base.href;
    }
  } catch {
    // Keep relative or incomplete server URLs editable instead of choosing an undocumented origin.
  }
  const body = operation.method === "GET" || operation.method === "HEAD" ? undefined : operation.body;
  if (body !== undefined && !headers.some((header) => header.key.toLowerCase() === "content-type")) {
    headers.push({ key: "Content-Type", value: "application/json" });
  }
  return { url, queries, headers, bodyText: body === undefined ? "" : JSON.stringify(body, null, 2) };
}

const externalYamlChange = Annotation.define<boolean>();
const yamlHighlight = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--studio-info)" }, { tag: tags.string, color: "var(--studio-positive)" },
  { tag: tags.comment, color: "var(--studio-muted)" }, { tag: tags.bool, color: "var(--studio-purple)" }, { tag: tags.number, color: "var(--studio-warning)" },
]));
const yamlStyle = EditorView.theme({
  "&": { height: "100%", color: "var(--studio-ink)", background: "var(--studio-editor)" },
  ".cm-content": { fontFamily: "var(--dp-mono)", paddingBlock: "10px" },
  ".cm-scroller": { overflow: "auto", fontSize: "13px", lineHeight: "1.65" },
  ".cm-gutters": { color: "var(--studio-muted)", background: "var(--dp-gutter)", borderColor: "var(--studio-line)" },
  ".cm-lineNumbers .cm-gutterElement": { paddingInline: "8px" },
  ".cm-cursor": { borderLeftColor: "var(--studio-ink)" },
});

function YamlEditor({ value, change }: { value: string; change: (value: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const initial = useRef(value);
  const onChange = useRef(change);
  useEffect(() => { onChange.current = change; }, [change]);
  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({ parent: host.current, doc: initial.current, extensions: [
      lineNumbers(), ...professionalEditorExtensions, yaml(), yamlHighlight, yamlStyle, history(), drawSelection({ drawRangeCursor: false }), keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.contentAttributes.of({ "aria-label": "OpenAPI YAML specification", spellcheck: "false" }),
      EditorView.updateListener.of((update) => { if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(externalYamlChange))) onChange.current(update.state.doc.toString()); }),
    ] });
    editor.current = view;
    return () => { editor.current = null; view.destroy(); };
  }, []);
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: [externalYamlChange.of(true), Transaction.addToHistory.of(false)] });
  }, [value]);
  return <div className="dp-yaml-editor" ref={host} />;
}

export function OpenApiImport({ onApply, onReview, readOnly = false, onAccessError, projectName }: {
  onApply: (operation: ImportedOperation, server: string) => boolean;
  readOnly?: boolean; onAccessError?: (status: number) => void;
  onReview: (section: "request" | "tests") => void;
  projectName?: string;
}) {
  const [spec, setSpec] = useState("");
  const [format, setFormat] = useState<"json" | "yaml">("json");
  const [selection, setSelection] = useState(new Set<number>());
  const [operations, setOperations] = useState<ImportedOperation[]>([]);
  const [fileName, setFileName] = useState("");
  const [index, setIndex] = useState(0);
  const [serverIndex, setServerIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const activeUpload = useRef<AbortController>(null);
  useEffect(() => () => activeUpload.current?.abort(), []);
  const dragDepth = useRef(0);
  const operation = operations[index];
  const server = operation?.servers[serverIndex] ?? "";

  function resetMapping() {
    setOperations([]);
    setSelection(new Set());
    setApplied(false);
    setIndex(0);
    setServerIndex(0);
    setError("");
  }

  function cancelAnalysis() {
    activeUpload.current?.abort();
    activeUpload.current = null;
    setLoading(false);
  }

  function removeFile() {
    cancelAnalysis();
    resetMapping();
    setFileName("");
    setSpec("");
  }

  function change(value: string) {
    cancelAnalysis();
    resetMapping();
    setSpec(value);
    setFileName("");
  }

  async function analyze(source = spec, sourceFormat = format, controller?: AbortController) {
    if (!controller) {
      cancelAnalysis();
      resetMapping();
      controller = new AbortController();
      activeUpload.current = controller;
    }
    const current = controller;
    setLoading(true);
    try {
      if (new TextEncoder().encode(source).length > 128 * 1024) throw new Error("Use a specification no larger than 128 KiB.");
      const response = await fetch("/api/imports/openapi", { method: "POST", headers: studioJsonHeaders,
        body: JSON.stringify({ source, format: sourceFormat }), signal: current.signal });
      const data: { operations?: ImportedOperation[]; message?: string } = await response.json();
      if (current.signal.aborted || activeUpload.current !== current) return;
      if (response.status === 401 || response.status === 403) onAccessError?.(response.status);
      if (!response.ok || !data.operations?.length) throw new Error(data.message ?? "No supported operations found.");
      setOperations(data.operations);
      setSelection(new Set([0]));
    } catch (problem) {
      if (!current.signal.aborted && activeUpload.current === current) setError(problem instanceof Error ? problem.message : "Could not analyze the specification.");
    } finally {
      if (activeUpload.current === current) { activeUpload.current = null; setLoading(false); }
    }
  }

  async function upload(files: FileList) {
    if (!files.length) return;
    cancelAnalysis();
    resetMapping();
    setFileName("");
    if (files.length !== 1) { setError("Choose one OpenAPI file at a time."); return; }
    const file = files[0];
    if (!/\.(json|ya?ml)$/i.test(file.name) || file.size > 128 * 1024) {
      setError("Choose a JSON or YAML file no larger than 128 KiB."); return;
    }
    const controller = new AbortController();
    activeUpload.current = controller;
    setLoading(true);
    try {
      const source = await file.text();
      if (controller.signal.aborted || activeUpload.current !== controller) return;
      const nextFormat = /\.json$/i.test(file.name) ? "json" : "yaml";
      setSpec(source);
      setFormat(nextFormat);
      setFileName(file.name);
      await analyze(source, nextFormat, controller);
    } catch {
      if (!controller.signal.aborted && activeUpload.current === controller) setError("The selected file could not be read.");
    } finally {
      if (activeUpload.current === controller) { activeUpload.current = null; setLoading(false); }
    }
  }
  return <div className="dp-page dp-workpage">
    <div className="dp-page-heading"><div className="dp-page-title"><span className="dp-page-icon"><FileUp size={20} /></span><div><h1 id="openapi-heading">OpenAPI Import</h1><p>Inspect a specification and prepare requests for review.</p></div></div></div>
    <div className="dp-workgrid dp-equal-grid dp-import-grid">
      <section className="dp-workpane dp-spec-pane" aria-label="OpenAPI specification" data-openapi-dropzone data-dragging={dragging}
        onDragEnter={(event) => {if(event.dataTransfer.types.includes("Files")){event.preventDefault();dragDepth.current++;setDragging(true);}}}
        onDragOver={(event) => {if(event.dataTransfer.types.includes("Files")){event.preventDefault();event.dataTransfer.dropEffect="copy";}}}
        onDragLeave={(event) => {if(!event.dataTransfer.types.includes("Files"))return;dragDepth.current=Math.max(0,dragDepth.current-1);if(!dragDepth.current)setDragging(false);}}
        onDrop={(event) => {if(!event.dataTransfer.types.includes("Files"))return;event.preventDefault();dragDepth.current=0;setDragging(false);void upload(event.dataTransfer.files);}}>
        <div className="dp-pane-heading"><div><h2>API specification</h2><p>OpenAPI 3.0 / 3.1 · Up to 128 KiB</p></div><div className="dp-actions">
          <Dropdown label="Specification format" value={format} options={[{value:"json",label:"JSON"},{value:"yaml",label:"YAML"}]} onChange={(next) => {setFormat(next);change(spec);}} />
          <Button onClick={() => change(format === "json" ? JSON.stringify({openapi:"3.0.3",info:{title:"Commerce API",version:"1.0.0"},paths:{"/api/products":{get:{responses:{"200":{description:"Product list"}}}}}},null,2) : "openapi: 3.0.3\ninfo:\n  title: Commerce API\n  version: 1.0.0\npaths:\n  /api/products:\n    get:\n      responses:\n        '200':\n          description: Product list")}>Load example</Button>
          <Button onClick={() => fileInput.current?.click()}>Upload file</Button><input ref={fileInput} hidden type="file" accept=".json,.yaml,.yml" aria-label="OpenAPI specification file" onChange={(event) => {if(event.currentTarget.files)void upload(event.currentTarget.files);event.currentTarget.value="";}} />
        </div></div>
        <p className="dp-help-line dp-spec-hint">{fileName || (dragging ? "Drop the specification here." : "Paste or drop a JSON or YAML OpenAPI 3 document.")}</p>
        {format === "json" ? <RequestJsonEditor className="dp-doc-editor" value={spec} onChange={change} label="OpenAPI JSON specification" fill validateWhileEditing={false} /> : <div className="dp-doc-editor"><YamlEditor value={spec} change={change} /></div>}
        {error && <Notice tone="error">{error}{spec.trim() && <Button disabled={loading} onClick={() => void analyze()}>Retry analysis</Button>}</Notice>}
        {loading && <LoadingState>Analyzing specification…</LoadingState>}
        <div className="dp-pane-toolbar dp-pane-footer"><span>{new TextEncoder().encode(spec).length} bytes {fileName && <Button variant="quiet" onClick={removeFile}>Remove file</Button>}</span><Button variant="primary" disabled={loading || !spec.trim()} onClick={() => void analyze()}><ScanLine size={14} />Validate and detect</Button></div>
      </section>
      <section className="dp-workpane" aria-label="Detected API operations"><div className="dp-pane-heading"><div><h2>Detected operations</h2><p>{operations.length ? `${selection.size} of ${operations.length} selected` : "Validate a specification to populate this panel."}</p></div>
        {!!operations.length && <Button onClick={() => setSelection(selection.size === operations.length ? new Set() : new Set(operations.map((_,i) => i)))}>{selection.size === operations.length ? "Clear selection" : "Select all"}</Button>}</div>
        <div className="dp-pane-body">{operations.length ? <div className="dp-table-wrap"><table className="dp-table dp-import-table"><thead><tr><th aria-label="Select operation" /><th>Method</th><th>Operation</th></tr></thead><tbody>
          {operations.map((item,i) => <tr key={i} data-selected={index === i}><td><input type="checkbox" aria-label={`Select ${item.method} ${item.path}`} checked={selection.has(i)} onChange={(event) => {const next=new Set(selection);if(event.target.checked)next.add(i);else next.delete(i);setSelection(next);setIndex(i);setServerIndex(0);setApplied(false);}} /></td><td><MethodTag method={item.method} /></td><td><button type="button" className="dp-text-button" onClick={() => {setIndex(i);setServerIndex(0);setApplied(false);}}><strong>{item.description || item.path}</strong><small>{item.path}</small></button></td></tr>)}
        </tbody></table></div> : <Blank title="No specification inspected">Review the specification and validate it to detect HTTP operations.</Blank>}
        {operation && <><div className="dp-tool-section"><h3>Endpoint mapping</h3><p className="dp-help-line"><MethodTag method={operation.method} /> <code className="wrap-anywhere">{operation.path}</code></p>{operation.servers.length > 0 && <Dropdown label="Server URL" value={String(serverIndex)} options={operation.servers.map((label,i) => ({value:String(i),label}))} onChange={(value) => {setServerIndex(Number(value));setApplied(false);}} />}
          <p>Documented responses: <code>{operation.responseStatuses.join(", ") || "none"}</code>. Review expected statuses in Tests.</p>
          {operation.bodySource && <p>Body source: {operation.bodySource}</p>}{!server && <p>Set a local sandbox URL after applying the operation.</p>}
          {server && server !== SANDBOX_ORIGIN && !server.startsWith(SANDBOX_ORIGIN+"/") && <p className="text-warning">Execution is limited to {SANDBOX_ORIGIN}. Review the imported server.</p>}
          {operation.parameters.some((parameter) => parameter.generated) && <p>Some parameters use generated sample values.</p>}
          {operation.warnings.map((warning) => <p className="text-warning" key={warning}>{warning}</p>)}</div>
          <Button variant="primary" disabled={loading || readOnly || !HTTP_METHODS.some((method) => method === operation.method)} onClick={() => {if(onApply(operation,server))setApplied(true);}}>Use endpoint <ArrowUpRight size={14} /></Button>
          {readOnly && <p className="dp-help-line">An editor role is required to open this endpoint as a draft.</p>}
          {applied && <p className="text-positive" role="status">Applied {operation.method} {operation.path}. <Button variant="quiet" onClick={() => onReview("request")}>Review request</Button><Button variant="quiet" onClick={() => onReview("tests")}>Review test rules</Button></p>}
        </>}
        <div className="dp-tool-section"><h3>Import destination</h3><div className="dp-config-grid"><div className="dp-field">Project<Dropdown label="Destination project" value="current" options={[{ value: "current", label: projectName ?? "Current project" }]} disabled onChange={() => {}} /></div><div className="dp-field">Folder<Dropdown label="Destination folder" value="save" options={[{ value: "save", label: "Choose when saving the request" }]} disabled onChange={() => {}} /></div></div><p className="dp-help-line">Use endpoint opens an in-memory draft. Choose its destination with Save.</p></div>
        <Button disabled title="Bulk persisted import is planned in Advanced Import."><Plus size={14} />Review import ({selection.size})</Button><p className="dp-help-line">Checkboxes are for planned bulk import. Use endpoint opens the operation shown above, independently of checkbox selection.</p>
        </div>
      </section>
    </div>
  </div>;
}

