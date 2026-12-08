/**
 * Purpose: Edits sandbox requests and displays the captured HTTP responses in the playground.
 */

"use client";

import { Cable, GitBranchPlus, LoaderCircle, Plus, Save, Send, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS, MAX_TIMEOUT_MS, SANDBOX_ORIGIN } from "./playground-config";
import { PlaygroundTests } from "./playground-tests";
import { PlaygroundWorkflow, type WorkflowDraftActions } from "./playground-workflow";
import { PlaygroundRegression, REGRESSION_EXAMPLE_URL } from "./playground-regression";
import { sendPlaygroundRequest } from "./playground-request-client";
import { emptyAuth, requestAuth, RequestAuthEditor } from "./playground-auth";
import { importedRequestValues, OpenApiImport } from "./openapi-import";
import { PlaygroundWorkspace, SplitPanels, type WorkspaceSection } from "./playground-workspace";
import { WorkspaceResponse } from "./workspace-response";
import { Button, MethodSelect, StatusBadge, Tabs, TabPanel } from "./workspace-controls";
import { JsonEditor, parseJson } from "./workspace-code";
import type { ImportedOperation } from "@/lib/imports/openApiMapping";
import { editorValues, savedDraft, type SavedRequest } from "@/features/workspace/workspace-data";
import { WorkspaceLibrary, type SavedLocation, type WorkspaceLibraryActions } from "@/features/workspace/workspace-library";

type Row = { id: number; key: string; value: string };
type Method = (typeof HTTP_METHODS)[number];
const requestSections = [["params", "Params"], ["headers", "Headers"], ["body", "Body"], ["auth", "Auth"]] as const;
const registrationUrl = `${SANDBOX_ORIGIN}/api/register`;
const exampleBody = JSON.stringify({ email: "dev@example.test", password: "example-password" }, null, 2);
const requestErrorStatus = { "invalid-request": "Invalid request", "network-error": "Network error", timeout: "Timed out" };

function KeyValueEditor({ label, rows, onChange }: { label: string; rows: Row[]; onChange: (rows: Row[]) => void }) {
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
          <input className="studio-control font-mono" aria-label={`${label} value ${index + 1}`} placeholder="Value" value={row.value} onChange={(event) => update(row.id, "value", event.target.value)} />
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

export function Playground() {
  const [section, setSection] = useState<WorkspaceSection>("request");
  const [method, setMethod] = useState<Method>("POST");
  const [url, setUrl] = useState(registrationUrl);
  const [timeout, setTimeoutValue] = useState(String(DEFAULT_TIMEOUT_MS));
  const [queries, setQueries] = useState<Row[]>([{ id: 0, key: "", value: "" }]);
  const [headers, setHeaders] = useState<Row[]>([{ id: 0, key: "Content-Type", value: "application/json" }]);
  const [bodyText, setBodyText] = useState(exampleBody);
  const [authDraft, setAuthDraft] = useState(emptyAuth);
  const [requestSection, setRequestSection] = useState<(typeof requestSections)[number][0]>("body");
  const [response, setResponse] = useState<{ key: string; result: RequestExecutionResult } | null>(null);
  const [sending, setSending] = useState(false);
  const [imported, setImported] = useState<{ operation: ImportedOperation; revision: number } | null>(null);
  const [chainError, setChainError] = useState<{ key: string; message: string } | null>(null);
  const [workspaceAvailable, setWorkspaceAvailable] = useState(false);
  const [saved, setSaved] = useState<{ location: SavedLocation; key: string; needsSecrets: boolean } | null>(null);
  const [saveError, setSaveError] = useState("");
  const library = useRef<WorkspaceLibraryActions>(null);
  const workflow = useRef<WorkflowDraftActions>(null);
  const bodyAllowed = method !== "GET" && method !== "HEAD";
  const auth = requestAuth(authDraft);
  const requestKey = JSON.stringify([method, url, timeout, queries, headers, bodyAllowed ? bodyText : "", auth]);
  const initialKey = useRef(requestKey);
  const dirty = requestKey !== (saved?.key ?? initialKey.current);
  const revision = useMemo(() => ({ length: requestKey.length }), [requestKey]);
  const result = response?.key === requestKey ? response.result : null;

  useEffect(() => {
    if (!workspaceAvailable || !dirty) return;
    function beforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [workspaceAvailable, dirty]);

  function navigate(target: WorkspaceSection) {
    setSection(target);
    window.scrollTo(0, 0);
  }

  function loadRegressionExample() {
    if (!replaceDraft()) return false;
    setSaved(null);
    setSaveError("");
    setMethod("GET");
    setUrl(REGRESSION_EXAMPLE_URL);
    setTimeoutValue(String(DEFAULT_TIMEOUT_MS));
    setQueries([{ id: 0, key: "", value: "" }]);
    setHeaders([]);
    setBodyText("");
    setAuthDraft(emptyAuth);
    setRequestSection("params");
    setResponse(null);
    setImported(null);
    return true;
  }

  function applyOperation(operation: ImportedOperation, server: string) {
    const method = HTTP_METHODS.find((item) => item === operation.method);
    if (!method || !replaceDraft()) return false;
    setSaved(null);
    setSaveError("");
    const values = importedRequestValues(operation, server);
    setMethod(method);
    setUrl(values.url);
    setQueries(values.queries.map((row, id) => ({ ...row, id })));
    setHeaders(values.headers.map((row, id) => ({ ...row, id })));
    setBodyText(values.bodyText);
    setAuthDraft(emptyAuth);
    setRequestSection("body");
    setResponse(null);
    setImported((current) => ({ operation, revision: (current?.revision ?? 0) + 1 }));
    navigate("request");
    return true;
  }

  function replaceDraft() {
    return !workspaceAvailable || !dirty || window.confirm("Discard unsaved changes to the current request?");
  }

  function openSavedRequest(request: SavedRequest, projectId: string) {
    if (!replaceDraft()) return;
    const values = editorValues(request);
    setMethod(values.method);
    setUrl(values.url);
    setTimeoutValue(values.timeout);
    setQueries(values.queries);
    setHeaders(values.headers);
    setBodyText(values.bodyText);
    setAuthDraft(values.auth);
    setRequestSection(request.config.auth.type !== "none" ? "auth" : request.config.body === undefined ? "params" : "body");
    setImported(null);
    setResponse(null);
    setSaveError("");
    setSaved({
      location: { projectId, collectionId: request.collectionId, requestId: request.id, name: request.name },
      key: JSON.stringify([values.method, values.url, values.timeout, values.queries, values.headers, values.bodyText, requestAuth(values.auth)]),
      needsSecrets: request.config.needsSecrets,
    });
    navigate("request");
  }

  function requestToSave() {
    const request = buildRequest();
    return {
      key: requestKey,
      draft: savedDraft({ method, url, timeoutMs: request.timeoutMs,
        config: { headers, queries, body: request.body, auth: authDraft } }),
    };
  }

  function saveRequest(update: boolean) {
    setSaveError("");
    try { library.current?.save(update); }
    catch (problem) { setSaveError(problem instanceof Error ? problem.message : "Could not save the request."); }
  }

  function setResult(nextResult: RequestExecutionResult) {
    setResponse({ key: requestKey, result: nextResult });
  }

  function showInvalid(message: string) {
    setResult({ kind: "invalid-request", message, durationMs: 0 });
  }

  function buildRequest(): HttpRequest {
    let target: URL;
    try {
      target = new URL(url.trim());
    } catch {
      throw new Error("Enter a valid absolute API URL.");
    }
    if (queries.some((row) => !row.key.trim() && row.value)) throw new Error("Each query value needs a name.");
    if (headers.some((row) => !row.key.trim() && row.value)) throw new Error("Each header value needs a name.");
    for (const row of queries) {
      if (row.key.trim()) target.searchParams.append(row.key.trim(), row.value);
    }

    const timeoutMs = Number(timeout);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new Error(`Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`);
    }

    let body: JsonValue | undefined;
    if (bodyAllowed && bodyText.trim()) {
      try {
        body = parseJson(bodyText) as JsonValue;
      } catch {
        setRequestSection("body");
        throw new Error("Enter valid JSON with finite numbers, or clear the request body.");
      }
    }

    const requestHeaders = new Headers();
    try {
      for (const row of headers) {
        if (row.key.trim()) requestHeaders.append(row.key.trim(), row.value);
      }
    } catch {
      setRequestSection("headers");
      throw new Error("A request header has an invalid name or value.");
    }

    return { method, url: target.href, timeoutMs, headers: Object.fromEntries(requestHeaders), body, auth };
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setResponse(null);

    let config: HttpRequest;
    try {
      config = buildRequest();
    } catch (error) {
      return showInvalid(error instanceof Error ? error.message : "Check the request configuration.");
    }

    setSending(true);
    try {
      setResult(await sendPlaygroundRequest(config));
    } catch {
      setResult({ kind: "network-error", message: "Could not reach the local playground endpoint. Check that Next.js is running.", durationMs: 0 });
    } finally {
      setSending(false);
    }
  }

  function addToChain() {
    try {
      const request = buildRequest();
      if (!workflow.current) return;
      workflow.current.appendRequest(request);
      setChainError(null);
      navigate("chains");
    } catch (error) {
      setChainError({ key: requestKey, message: error instanceof Error ? error.message : "Could not add the request to the chain." });
    }
  }

  const toolbar = <form aria-label="Send a request" className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg border border-line bg-panel p-2 sm:grid-cols-[6rem_minmax(0,1fr)_6.5rem_auto_auto]" onSubmit={send} noValidate>
    <MethodSelect value={method} onChange={setMethod} className="w-full" />
    <input aria-label="API URL" className="studio-control col-span-4 row-start-1 w-full font-mono sm:col-span-1 sm:row-auto" type="url"
      spellCheck={false} placeholder="Enter API URL" value={url} onChange={(event) => setUrl(event.target.value)} />
    <label className="flex min-w-0 items-center gap-1.5">
      <span className="sr-only">Timeout (ms)</span>
      <input title="Request timeout in milliseconds" className="studio-control w-full font-mono" type="number" min={1} max={MAX_TIMEOUT_MS}
        step={1} value={timeout} onChange={(event) => setTimeoutValue(event.target.value)} />
      <span aria-hidden="true" className="shrink-0 text-xs text-secondary">ms</span>
    </label>
    <Button variant="primary" type="submit" disabled={sending} className="px-3">
      {sending ? <LoaderCircle size={15} aria-hidden="true" className="motion-safe:animate-spin" /> : <Send size={15} aria-hidden="true" />}
      {sending ? "Sending…" : "Send"}
    </Button>
    <Button aria-label="Add to Chain" title="Add to Chain" onClick={addToChain} className="px-2.5">
      <GitBranchPlus size={15} aria-hidden="true" /><span className="hidden lg:inline">Add to Chain</span>
    </Button>
    {chainError?.key === requestKey && <p role="alert" className="col-span-full px-1 text-xs text-negative">{chainError.message}</p>}
  </form>;

  const requestPanel = <section aria-labelledby="request-heading" className="flex h-full min-h-0 min-w-0 flex-col rounded-lg border border-line bg-panel">
    <h2 id="request-heading" className="flex min-h-11 shrink-0 items-center gap-2 border-b border-line px-3 text-sm font-semibold">
      <Cable size={15} aria-hidden="true" className="text-muted" /> Request
    </h2>
    <div className="shrink-0 border-b border-line">
      <Tabs label="Request configuration" group="request" items={requestSections} value={requestSection} onChange={setRequestSection} />
    </div>
    <TabPanel group="request" id="params" active={requestSection === "params"} className="lg:min-h-0 lg:flex-1 lg:overflow-auto">
      <KeyValueEditor label="Query parameter" rows={queries} onChange={setQueries} />
    </TabPanel>
    <TabPanel group="request" id="headers" active={requestSection === "headers"} className="lg:min-h-0 lg:flex-1 lg:overflow-auto">
      <KeyValueEditor label="Header" rows={headers} onChange={setHeaders} />
    </TabPanel>
    <TabPanel group="request" id="body" active={requestSection === "body"} className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      <JsonEditor label="JSON body" value={bodyText} onChange={setBodyText} disabled={!bodyAllowed} fill />
      <p className="shrink-0 border-t border-line px-3 py-2 text-xs text-secondary">
        {bodyAllowed ? "Leave blank to send an empty body." : `${method} requests are sent without a body.`}
      </p>
    </TabPanel>
    <TabPanel group="request" id="auth" active={requestSection === "auth"} className="lg:min-h-0 lg:flex-1 lg:overflow-auto">
      <div className="p-3"><RequestAuthEditor draft={authDraft} onChange={setAuthDraft} /></div>
    </TabPanel>
  </section>;

  const latest = sending ? "Sending request…" : result?.kind === "response"
    ? <span className="flex items-center gap-2"><StatusBadge tone={result.statusCode >= 400 ? "negative" : result.statusCode >= 300 ? "warning" : "positive"}>HTTP {result.statusCode}</StatusBadge><span className="font-mono">{result.durationMs.toFixed(1)} ms</span></span>
    : result ? requestErrorStatus[result.kind] : "Ready";

  const requestActions = workspaceAvailable ? <div className="flex min-w-0 flex-wrap items-center gap-2" aria-label="Saved request actions">
    {saved && <span className="max-w-45 truncate font-medium" title={saved.location.name}>{saved.location.name}</span>}
    <span className="text-xs text-secondary">{saved ? dirty ? "Unsaved changes" : "Saved" : "Unsaved request"}</span>
    {saved?.needsSecrets && <span className="text-xs text-warning" title="Credentials stay in the current editor and are blank when reopened">Credentials are omitted from saved requests</span>}
    <Button onClick={() => saveRequest(false)}><Save size={14} aria-hidden="true" />{saved ? "Save as new request" : "Save request"}</Button>
    {saved && <Button onClick={() => saveRequest(true)}>Save changes</Button>}
    {saveError && <p role="alert" className="basis-full text-xs text-negative">{saveError}</p>}
  </div> : null;

  const savedLibrary = <WorkspaceLibrary ref={library} active={saved?.location ?? null} readDraft={requestToSave}
    onAvailability={setWorkspaceAvailable} openRequest={openSavedRequest}
    savedRequest={(location, key, needsSecrets) => setSaved({ location, key, needsSecrets })}
    removed={(scope) => setSaved((current) => current && current.location.projectId === scope.projectId &&
      (!scope.collectionId || current.location.collectionId === scope.collectionId) &&
      (!scope.requestId || current.location.requestId === scope.requestId) ? null : current)} />;

  return <PlaygroundWorkspace section={section} onNavigate={navigate} toolbar={toolbar} library={savedLibrary} requestActions={requestActions}
    sandboxOrigin={SANDBOX_ORIGIN} latest={latest} panels={{
    request: <SplitPanels request={requestPanel} response={<WorkspaceResponse result={result} busy={sending} />} />,
    openapi: <OpenApiImport onApply={applyOperation} onReview={navigate} />,
    tests: <PlaygroundTests key={imported?.revision ?? 0} auth={auth} imported={imported?.operation}
      buildRequest={buildRequest} bodyText={bodyAllowed ? bodyText : ""} requestKey={requestKey}
      registrationDefaults={!imported && method === "POST" && url.trim().split(/[?#]/, 1)[0] === registrationUrl} />,
    chains: <PlaygroundWorkflow ref={workflow} />,
    regression: <PlaygroundRegression response={result?.kind === "response" ? result : undefined} revision={revision}
      exampleLoaded={method === "GET" && url.trim() === REGRESSION_EXAMPLE_URL} buildRequest={buildRequest} onLoadExample={loadRegressionExample} />,
  }} />;
}
