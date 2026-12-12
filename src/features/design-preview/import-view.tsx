/** Purpose: Edits local OpenAPI documents and imports selected operations into the demo catalog. */

import { useEffect, useRef, useState } from "react";
import { FileUp, Plus, ScanLine } from "lucide-react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { parseDocument } from "yaml";
import { Button, Dropdown, MethodTag } from "@/features/playground/workspace-controls";
import { HTTP_METHODS } from "@/features/playground/playground-config";
import type { Project } from "./demo-data";
import { PageHeading } from "./management-views";
import { activeLineExtensions, PreviewJsonEditor } from "./preview-code-editor";
import { ActionButton, Blank, Dialog } from "./preview-controls";
import { focusResult, useUnsavedPage } from "./preview-interactions";

type Format = "json" | "yaml";
export type ImportOperation = { method: string; path: string; name: string };
export type ImportedRequest = { projectId: string; requestId: string };
const limit = 256 * 1024;
const example = {
  openapi: "3.0.3", info: { title: "Commerce API", version: "1.0.0" }, paths: {
    "/v1/products": { get: { summary: "List products", responses: { "200": { description: "Product list" } } } },
    "/v1/orders": {
      get: { summary: "List orders", responses: { "200": { description: "Order history" } } },
      post: { summary: "Create order", responses: { "201": { description: "Order created" } } },
    },
  },
};
const yamlExample = [
  "openapi: 3.0.3", "info:", "  title: Commerce API", "  version: 1.0.0", "paths:",
  "  /v1/products:", "    get:", "      summary: List products", "      responses:", "        '200':", "          description: Product list",
  "  /v1/orders:", "    post:", "      summary: Create order", "      responses:", "        '201':", "          description: Order created",
].join("\n");

const yamlLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^#.*/)) return "comment";
    if (stream.match(/^(?:"[^"]*"|'[^']*'|[^:#\n]+)(?=:\s|:$)/)) return "propertyName";
    if (stream.match(/^(?:true|false|null)\b/)) return "bool";
    if (stream.match(/^-?\d+(?:\.\d+)?(?=\s|$)/)) return "number";
    stream.skipToEnd();
    return "string";
  },
});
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
      lineNumbers(), ...activeLineExtensions, yamlLanguage, yamlHighlight, yamlStyle, history(), keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.contentAttributes.of({ "aria-label": "OpenAPI YAML specification", spellcheck: "false" }),
      EditorView.updateListener.of((update) => { if (update.docChanged) onChange.current(update.state.doc.toString()); }),
    ] });
    editor.current = view;
    return () => view.destroy();
  }, []);
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  }, [value]);
  return <div className="dp-yaml-editor" ref={host} />;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function inspectDocument(spec: string, format: Format) {
  if (new TextEncoder().encode(spec).length > limit) throw Error("The specification exceeds the 256 KiB preview limit.");
  const yaml = format === "yaml" ? parseDocument(spec, { uniqueKeys: true }) : null;
  if (yaml?.errors.length) throw Error(yaml.errors[0].message);
  const root = object(yaml ? yaml.toJS({ maxAliasCount: 0 }) : JSON.parse(spec));
  const paths = object(root?.paths);
  if (typeof root?.openapi !== "string" || !/^3\./.test(root.openapi) || !paths) throw Error("Use an OpenAPI 3 document with a paths object.");
  const warnings: string[] = [];
  if (!object(root.info)?.title) warnings.push("The document has no API title.");
  const rows: ImportOperation[] = [];
  let skipped = 0;
  let missingResponses = 0;
  for (const [path, value] of Object.entries(paths)) {
    const entry = object(value);
    if (!path.startsWith("/") || !entry || typeof entry.$ref === "string") { skipped++; continue; }
    for (const [key, value] of Object.entries(entry)) {
      const method = HTTP_METHODS.find((item) => item === key.toUpperCase());
      if (!method) continue;
      const operation = object(value);
      if (!operation) { skipped++; continue; }
      if (!object(operation.responses)) missingResponses++;
      const name = [operation.summary, operation.operationId].find((part) => typeof part === "string" && part.trim()) as string | undefined;
      rows.push({ path, method, name: name?.trim().slice(0, 70) || path.slice(0, 70) });
    }
  }
  if (skipped) warnings.push(`${skipped} referenced or invalid path entries were skipped. References are never fetched in this preview.`);
  if (missingResponses) warnings.push(`${missingResponses} ${missingResponses === 1 ? "operation has" : "operations have"} no response definitions.`);
  if (!rows.length) warnings.push("No supported HTTP operations were detected.");
  return { rows, warnings };
}

const operationKey = (row: ImportOperation) => `${row.method} ${row.path}`;
export function ImportView({ projects, activeProject, importInto, openRequest }: {
  projects: Project[]; activeProject?: string; importInto: (projectId: string, folderId: string, operations: ImportOperation[]) => ImportedRequest;
  openRequest: (entry: ImportedRequest) => void;
}) {
  const [format, setFormat] = useState<Format>("json");
  const [spec, setSpec] = useState("");
  const [inspection, setInspection] = useState<ReturnType<typeof inspectDocument> | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [destination, setDestination] = useState("");
  const [folder, setFolder] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [summary, setSummary] = useState("");
  const [imported, setImported] = useState<ImportedRequest | null>(null);
  const [reading, setReading] = useState(false);
  const [savedSpec, setSavedSpec] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const inspectionHeading = useRef<HTMLHeadingElement>(null);
  const finished = useRef<HTMLDivElement>(null);
  const readSequence = useRef(0);
  const submitting = useRef(false);
  const errorId = "dp-spec-error";
  useUnsavedPage(spec !== savedSpec);
  const project = projects.find(({ id }) => id === destination) ?? projects.find(({ id }) => id === activeProject) ?? projects[0];
  const activeFolder = project?.folders.find(({ id }) => id === folder);
  const chosen = inspection?.rows.filter((row) => selection.has(operationKey(row))) ?? [];
  const canOpen = imported && projects.some(({ id, folders }) => id === imported.projectId &&
    folders.some(({ requests }) => requests.some((request) => request.id === imported.requestId)));
  const inspectReason = reading ? "Wait for the selected file to load." : !spec.trim() ? "Paste a specification, load the example, or upload a file." : undefined;
  const reviewReason = !project ? "Choose a project before importing." : !chosen.length ? "Validate the document and select an operation first." : undefined;
  function change(next: string) {
    readSequence.current++;
    setReading(false);
    setSpec(next); setInspection(null); setSelection(new Set()); setError(""); setSummary("");
    setImported(null);
  }
  function inspect() {
    if (inspectReason) return;
    try {
      const result = inspectDocument(spec, format);
      setInspection(result); setSelection(new Set(result.rows.map(operationKey))); setError(""); setSummary("");
      setImported(null);
      focusResult(inspectionHeading);
    } catch (error) {
      setInspection(null); setSelection(new Set()); setError(error instanceof Error ? error.message : "Check the specification format.");
    }
  }
  return <div className="dp-page dp-workpage">
    <PageHeading icon={<FileUp size={20} />} title="OpenAPI import" description="Validate a local specification and select requests for the demo catalog." action={<span className="dp-preview-chip">Local import</span>} />
    <div className="dp-workgrid dp-equal-grid">
      <section className="dp-workpane dp-spec-pane" aria-label="Specification editor">
        <div className="dp-pane-heading"><h2>Specification</h2><div className="dp-actions">
          <Dropdown label="Specification format" value={format} options={[{ value: "json", label: "JSON" }, { value: "yaml", label: "YAML" }]} onChange={(next) => { if (next !== format) { setFormat(next); change(spec); } }} />
          <Button onClick={() => { const sample = format === "json" ? JSON.stringify(example, null, 2) : yamlExample; change(sample); setSavedSpec(sample); }}>Load example</Button>
          <ActionButton reason={reading ? "A file is loading." : undefined} onClick={() => file.current?.click()}>{reading ? "Reading file…" : "Upload file"}</ActionButton>
          <input type="file" ref={file} hidden accept=".json,.yaml,.yml,application/json,text/yaml" onChange={async (event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (!selected) return;
            if (selected.size > limit) { setError("The file exceeds the 256 KiB preview limit."); return; }
            const sequence = ++readSequence.current;
            setReading(true); setError("");
            try {
              const content = await selected.text();
              if (sequence !== readSequence.current) return;
              setFormat(/\.ya?ml$/i.test(selected.name) ? "yaml" : "json");
              change(content);
            } catch {
              if (sequence !== readSequence.current) return;
              setReading(false); setError("The selected file could not be read.");
            }
          }} />
        </div></div>
        <p className="dp-help-line dp-spec-hint">Paste or upload a JSON or YAML OpenAPI 3 document.</p>
        {format === "json" ? <PreviewJsonEditor className="dp-doc-editor" value={spec} onChange={change} label="OpenAPI JSON specification" fill />
          : <div className="dp-doc-editor"><YamlEditor value={spec} change={change} /></div>}
        {error && <p id={errorId} className="dp-form-message text-negative" role="alert">{error}</p>}
        <div className="dp-pane-toolbar dp-pane-footer"><span>{new TextEncoder().encode(spec).length} bytes</span><ActionButton variant="primary"
          aria-describedby={error ? errorId : undefined} reason={inspectReason} onClick={inspect}><ScanLine size={14} />Validate and detect</ActionButton></div>
      </section>
      <section className="dp-workpane" aria-label="Detected API operations">
        <div className="dp-pane-heading"><div><h2 ref={inspectionHeading} tabIndex={-1}>Detected operations</h2><p aria-live="polite">{inspection ? `${chosen.length} of ${inspection.rows.length} selected` : "Validate a specification to populate this panel."}</p></div>
          {inspection && inspection.rows.length > 0 && <Button onClick={() => setSelection(chosen.length === inspection.rows.length ? new Set() : new Set(inspection.rows.map(operationKey)))}>{chosen.length === inspection.rows.length ? "Clear selection" : "Select all"}</Button>}</div>
        <div className="dp-pane-body">
          {summary && <div ref={finished} tabIndex={-1} className="dp-pane-toolbar dp-form-message">
            <span className="text-positive" role="status">{summary}</span>
            {canOpen && <Button onClick={() => openRequest(imported)}>Open imported request</Button>}
          </div>}
          {inspection?.warnings.map((warning) => <p className="dp-form-message text-warning" key={warning}>{warning}</p>)}
          {inspection?.rows.length ? <div className="dp-table-wrap"><table className="dp-table dp-import-table"><thead><tr><th aria-label="Select operation" /><th>Method</th><th>Operation</th></tr></thead><tbody>
            {inspection.rows.map((row) => <tr key={operationKey(row)}><td><input type="checkbox" checked={selection.has(operationKey(row))} aria-label={`Select ${operationKey(row)}`} onChange={(event) => {
              const next = new Set(selection);
              if (event.target.checked) next.add(operationKey(row)); else next.delete(operationKey(row));
              setSelection(next);
            }} /></td><td><MethodTag method={row.method} /></td><td><strong>{row.name}</strong><small className="font-mono">{row.path}</small></td></tr>)}
          </tbody></table></div> : <Blank title={inspection ? "No operations found" : "No specification inspected"}>Review the specification and validate it to detect HTTP operations.</Blank>}
          <div className="dp-tool-section"><h3>Import destination</h3><div className="dp-config-grid">
            <div className="dp-field">Project<Dropdown label="Destination project" value={project?.id ?? ""} options={projects.map(({ id, name }) => ({ value: id, label: name }))}
              onChange={(id) => { setDestination(id); setFolder(""); }} /></div>
            <div className="dp-field">Folder<Dropdown label="Destination folder" value={activeFolder?.id ?? ""} options={[{ value: "", label: "New OpenAPI folder" }, ...(project?.folders.map(({ id, name }) => ({ value: id, label: name })) ?? [])]} disabled={!project} onChange={setFolder} /></div>
          </div></div>
          <ActionButton variant="primary" className="self-start" reason={reviewReason} onClick={() => { submitting.current = false; setConfirm(true); }}><Plus size={14} />Review import</ActionButton>
        </div>
      </section>
    </div>
    {confirm && project && <Dialog title="Import selected requests" description={`Add ${chosen.length} ${chosen.length === 1 ? "request" : "requests"} to ${project.name} / ${activeFolder?.name ?? "OpenAPI imports"}. Requests are added to the demo catalog.`} close={() => setConfirm(false)}>
      <div className="dp-dialog-actions"><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="primary" onClick={() => {
        if (submitting.current || !chosen.length) return;
        submitting.current = true;
        setImported(importInto(project.id, activeFolder?.id ?? "", chosen));
        setSavedSpec(spec);
        setSummary(`Imported ${chosen.length} ${chosen.length === 1 ? "request" : "requests"} into ${project.name}.`);
        setConfirm(false);
        setSelection(new Set());
        focusResult(finished);
      }}>Import requests</Button></div>
    </Dialog>}
  </div>;
}
