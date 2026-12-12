/**
 * Purpose: Uploads OpenAPI files and lets the user review and apply an imported operation.
 */

"use client";

import { studioJsonHeaders } from "@/features/account/account-client";
import { useRef, useState } from "react";
import { ArrowUpRight, FileCheck2, FileUp, X } from "lucide-react";
import type { ImportedOperation } from "@/lib/imports/openApiMapping";
import { HTTP_METHODS, SANDBOX_ORIGIN } from "./playground-config";
import { Button, Dropdown, LoadingState, MethodTag, Notice } from "./workspace-controls";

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

export function OpenApiImport({ onApply, onReview, readOnly = false, onAccessError }: {
  onApply: (operation: ImportedOperation, server: string) => boolean;
  readOnly?: boolean; onAccessError?: (status: number) => void;
  onReview: (section: "request" | "tests") => void;
}) {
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
  const dragDepth = useRef(0);
  const operation = operations[index];
  const server = operation?.servers[serverIndex] ?? "";

  function removeFile() {
    activeUpload.current?.abort();
    activeUpload.current = null;
    setFileName("");
    setLoading(false);
    setError("");
    setOperations([]);
    setApplied(false);
    setIndex(0);
    setServerIndex(0);
  }

  async function upload(files: FileList) {
    if (!files.length) return;
    removeFile();
    if (files.length !== 1) {
      setError("Choose one OpenAPI file at a time.");
      return;
    }
    const file = files[0];
    setFileName(file.name);
    if (!/\.(json|ya?ml)$/i.test(file.name) || file.size > 128 * 1024) {
      setError("Choose a JSON or YAML file no larger than 128 KiB.");
      return;
    }
    const controller = new AbortController();
    activeUpload.current = controller;
    setLoading(true);
    try {
      const response = await fetch("/api/imports/openapi", {
        method: "POST", headers: studioJsonHeaders,
        body: JSON.stringify({ source: await file.text(), format: /\.json$/i.test(file.name) ? "json" : "yaml" }),
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) onAccessError?.(response.status);
      const data: { operations?: ImportedOperation[]; message?: string } = await response.json();
      if (!response.ok || !data.operations?.length) throw new Error(data.message ?? "Could not import the specification.");
      if (controller.signal.aborted) return;
      setOperations(data.operations);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not import the specification.");
    } finally {
      if (activeUpload.current === controller) {
        activeUpload.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <section className="mx-auto min-w-0 max-w-5xl" aria-labelledby="openapi-heading">
      <header className="mb-4 space-y-1 border-b border-line pb-3">
        <h1 id="openapi-heading" className="studio-page-title">OpenAPI Import</h1>
        <p className="text-secondary">Import a specification, then choose an endpoint to populate its request and test rules.</p>
      </header>
      <div className="space-y-3 rounded-lg border border-line bg-panel p-4">
      <div data-openapi-dropzone
        onDragEnter={(event) => {
          event.preventDefault();
          if (!event.dataTransfer.types.includes("Files")) return;
          dragDepth.current++;
          setDragging(true);
        }}
        onDragOver={(event) => { event.preventDefault(); if (event.dataTransfer.types.includes("Files")) event.dataTransfer.dropEffect = "copy"; }}
        onDragLeave={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (!dragDepth.current) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          void upload(event.dataTransfer.files);
        }}
        className={`grid min-h-32 min-w-0 content-center justify-items-center gap-2 rounded-md border border-dashed p-4 text-center sm:min-h-40 ${dragging
          ? "border-accent bg-active" : "border-control bg-background"}`}>
        <FileUp aria-hidden="true" size={23} strokeWidth={1.6} className="text-accent-ink" />
        <p className="font-semibold">Drop an OpenAPI specification here</p>
        <p className="text-xs text-secondary">OpenAPI 3.0 or 3.1 · JSON or YAML · Up to 128 KiB</p>
        <Button variant="outline" onClick={() => fileInput.current?.click()}>{fileName ? "Replace file" : "Choose file"}</Button>
        <input ref={fileInput} type="file" aria-label="OpenAPI specification file" accept=".json,.yaml,.yml" hidden onChange={(event) => {
          if (event.currentTarget.files) void upload(event.currentTarget.files);
          event.currentTarget.value = "";
        }} />
      </div>
      {fileName && <div className="flex min-w-0 items-center gap-2 rounded-md border border-line px-2 py-1">
        <FileCheck2 size={15} aria-hidden="true" className="shrink-0 text-secondary" />
        <span className="min-w-0 flex-1 wrap-anywhere">{fileName}</span>
        <Button variant="quiet" aria-label="Remove file" title="Remove file" onClick={removeFile}><X size={15} aria-hidden="true" /></Button>
      </div>}
      {loading && <LoadingState>Importing specification…</LoadingState>}
      {error && <Notice tone="error">{error}</Notice>}
      {operation && (
        <div className="min-w-0 space-y-3 border-t border-line pt-3">
          <p role="status" className="wrap-anywhere text-positive">Imported {operations.length} {operations.length === 1 ? "endpoint" : "endpoints"}.</p>
          <div className="grid min-w-0 items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div className="grid min-w-0 gap-1"><span>Endpoint</span>
              <Dropdown label="Endpoint" value={String(index)} disabled={loading}
                onChange={(value) => { setIndex(Number(value)); setServerIndex(0); setApplied(false); }}
                options={operations.map((item, i) => ({
                  value: String(i), label: `${item.method} ${item.path}`,
                  content: <span className="flex min-w-0 items-center gap-2"><MethodTag method={item.method} /><code className="truncate">{item.path}</code></span>,
                }))} />
            </div>
            {operation.servers.length > 0 && <div className="grid min-w-0 gap-1"><span>Server URL</span>
              <Dropdown className="font-mono" label="Server URL" value={String(serverIndex)} disabled={loading}
                onChange={(value) => { setServerIndex(Number(value)); setApplied(false); }}
                options={operation.servers.map((item, i) => ({ value: String(i), label: item }))} />
            </div>}
            <Button variant="primary" disabled={loading || readOnly || !HTTP_METHODS.some((method) => method === operation.method)} onClick={() => {
              if (onApply(operation, server)) setApplied(true);
            }}>Use endpoint <ArrowUpRight size={14} aria-hidden="true" /></Button>
          </div>
          {readOnly && <p className="text-secondary">An editor role is required to open this endpoint as a draft.</p>}
          {applied && <p role="status" className="wrap-anywhere text-positive">Applied {operation.method} {operation.path}. <button type="button" className="cursor-pointer underline" onClick={() => onReview("request")}>Review request</button> or <button type="button" className="cursor-pointer underline" onClick={() => onReview("tests")}>review test rules</button>.</p>}
          {operation.description && <p className="wrap-anywhere">{operation.description}</p>}
          <p className="text-secondary">Documented responses: <code>{operation.responseStatuses.join(", ") || "none"}</code>. Review expected statuses in Tests.</p>
          {operation.bodySource && <p className="text-secondary">Body source: {operation.bodySource}. Review and edit before testing.</p>}
          {!server && <p className="text-secondary">No server URL was documented. Enter the local sandbox URL after applying the endpoint.</p>}
          {server && !server.startsWith(SANDBOX_ORIGIN + "/") && server !== SANDBOX_ORIGIN && <p className="wrap-anywhere text-warning">Execution is limited to {SANDBOX_ORIGIN}. Review the imported server URL.</p>}
          {!HTTP_METHODS.some((method) => method === operation.method) && <p className="text-secondary">This method is unavailable in the playground.</p>}
          {operation.parameters.some((parameter) => parameter.generated) && <p className="text-secondary">Some parameters use generated sample values.</p>}
          {operation.warnings.length > 0 && <ul className="list-disc space-y-1 rounded-md bg-warning-bg py-2 pr-3 pl-6 wrap-anywhere text-warning">{operation.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
        </div>
      )}
      </div>
    </section>
  );
}
