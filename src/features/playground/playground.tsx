/**
 * Purpose: Edits sandbox requests and displays the captured HTTP responses in the playground.
 */

"use client";

import { Cable, LoaderCircle, Save, Send } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { HttpRequest } from "@/engine/types/request.types";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS, SANDBOX_ORIGIN } from "./playground-config";
import { PlaygroundTests } from "./playground-tests";
import { PlaygroundWorkflow, type WorkflowDraftActions } from "./playground-workflow";
import { PlaygroundRegression, REGRESSION_EXAMPLE_URL } from "./playground-regression";
import { sendPlaygroundRequest } from "./playground-request-client";
import { emptyAuth, requestAuth, RequestAuthEditor } from "./playground-auth";
import { importedRequestValues, OpenApiImport } from "./openapi-import";
import { PlaygroundWorkspace, SplitPanels } from "./playground-workspace";
import { WorkspaceResponse } from "./workspace-response";
import { ActionMenu, Button, MethodSelect, Notice, StatusBadge, Tabs, TabPanel } from "./workspace-controls";
import { JsonEditor } from "./workspace-code";
import type { ImportedOperation } from "@/lib/imports/openApiMapping";
import { editorValues, type SavedRequest } from "@/features/workspace/workspace-data";
import { useProjectEnvironments } from "@/features/workspace/environment-client";
import { EnvironmentPanel, EnvironmentSelector, EnvironmentUrlPreview, EnvironmentVariableFeedback } from "@/features/workspace/environment-panel";
import type { AccountIdentity } from "@/lib/auth";
import { WorkspaceLibrary, type SavedLocation, type WorkspaceLibraryActions } from "@/features/workspace/workspace-library";
import { ProjectsPage } from "@/features/workspace/projects-page";
import { useProjectCatalog } from "@/features/workspace/project-catalog";
import { workspaceLocation, type WorkspaceSection } from "@/features/workspace/workspace-location";
import { RequestTimeoutDialog } from "./request-timeout-dialog";
import { WorkspaceSwitcher } from "@/features/workspace/workspace-switcher";
import { TeamSettings } from "@/features/workspace/team-settings";
import { loadWorkspaceRequest, type RequestScope } from "@/features/workspace/workspace-request-client";
import { teamRequest } from "@/features/workspace/team-client";
import type { WorkspaceSummary } from "@/features/workspace/team-data";

import { buildRequestDraft, exampleBody, registrationUrl, RequestDraftError, serializeRequestDraft, withQueryParameters, type DraftRow as Row } from "./request-draft";
import { KeyValueEditor } from "./request-rows";
type Method = (typeof HTTP_METHODS)[number];
const requestSections = [["params", "Params"], ["headers", "Headers"], ["body", "Body"], ["auth", "Auth"]] as const;
const requestErrorStatus = { "invalid-request": "Invalid request", "network-error": "Network error", timeout: "Timed out", cancelled: "Cancelled" };

export function Playground({ user, development, initialWorkspaces, initialWorkspace, initialProjectId, initialSection, initialError, initialRequest }: {
  user: AccountIdentity; development: boolean; initialWorkspaces: WorkspaceSummary[]; initialWorkspace?: WorkspaceSummary;
  initialProjectId?: string; initialSection: WorkspaceSection; initialError: string; initialRequest?: RequestScope;
}) {
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [selection, setSelection] = useState({ id: initialWorkspace?.id, section: initialSection, projectId: initialProjectId });
  const [error, setError] = useState(initialError);
  const [refreshing, setRefreshing] = useState(false);
  const personal = workspaces.find((workspace) => workspace.type === "PERSONAL");
  const active = workspaces.find((workspace) => workspace.id === selection.id) ?? personal;

  function select(workspace: WorkspaceSummary | undefined, section: WorkspaceSection = "projects") {
    window.history.replaceState(null, "", workspaceLocation(new URL(window.location.href), workspace?.type === "TEAM" ? workspace.id : undefined, undefined, section));
    setSelection({ id: workspace?.id, section, projectId: undefined });
    setError("");
    window.scrollTo(0, 0);
  }

  async function refresh() {
    setRefreshing(true);
    try {
      setError("");
      const { workspaces } = await teamRequest<{ workspaces: WorkspaceSummary[] }>("teams");
      setWorkspaces(workspaces);
      if (!active) {
        const requested = new URLSearchParams(window.location.search).get("workspace");
        select(workspaces.find(({ id }) => id === requested) ?? workspaces.find(({ type }) => type === "PERSONAL"));
      }
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not refresh the workspace list."); }
    finally { setRefreshing(false); }
  }

  return <WorkspaceEditor key={active?.id ?? "local"} user={user} development={development} active={active} workspaces={workspaces}
    initialSection={selection.section} initialProjectId={selection.projectId} initialRequest={active?.id === initialWorkspace?.id && selection.projectId === initialProjectId ? initialRequest : undefined} switchError={error} refreshing={refreshing} selectWorkspace={select} refreshWorkspaces={refresh}
    onCreate={(workspace) => setWorkspaces((current) => [...current, workspace])}
    onExit={() => {
      setWorkspaces((current) => current.filter((workspace) => workspace.id !== active?.id));
      select(personal);
    }} />;
}

function WorkspaceEditor({ user, development, active, workspaces, initialSection, initialProjectId, initialRequest, switchError, refreshing, selectWorkspace, refreshWorkspaces, onCreate, onExit }: {
  user: AccountIdentity; development: boolean; active?: WorkspaceSummary; workspaces: WorkspaceSummary[];
  initialSection: WorkspaceSection; initialProjectId?: string; initialRequest?: RequestScope; switchError: string; refreshing: boolean; selectWorkspace: (workspace: WorkspaceSummary, section?: WorkspaceSection) => void;
  refreshWorkspaces: () => void; onCreate: (workspace: WorkspaceSummary) => void; onExit: () => void;
}) {
  const [section, setSection] = useState<WorkspaceSection>(initialSection);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [timeoutOpen, setTimeoutOpen] = useState(false);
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
  const [saved, setSaved] = useState<{ location: SavedLocation; key: string; needsSecrets: boolean } | null>(null);
  const [saveError, setSaveError] = useState("");
  const [dirtyEnvironmentProject, setDirtyEnvironmentProject] = useState<string>();
  const library = useRef<WorkspaceLibraryActions>(null);
  const workflow = useRef<WorkflowDraftActions>(null);
  const openedTools = useRef(false);
  const readOnly = active?.role === "VIEWER";
  const catalog = useProjectCatalog(active?.id);
  const workspaceAvailable = Boolean(active && catalog.projects);
  const project = catalog.projects?.find((item) => item.id === projectId);
  const unavailableProject = projectId && !project && !catalog.pending && !catalog.error;
  const environmentDirty = Boolean(project && dirtyEnvironmentProject === project.id);
  const environments = useProjectEnvironments(active?.id, project?.id);
  const environment = project && environments.active ? { projectId: project.id, environmentId: environments.active.id, revision: environments.active.updatedAt } : undefined;
  const bodyAllowed = method !== "GET" && method !== "HEAD";
  const auth = requestAuth(authDraft);
  const requestKey = JSON.stringify([method, url, timeout, queries, headers, bodyAllowed ? bodyText : "", auth]);
  const initialKey = useRef(requestKey);
  const dirty = requestKey !== (saved?.key ?? initialKey.current);
  const environmentReady = (!projectId || Boolean(project)) && environments.runnable;
  const scopeKey = JSON.stringify([projectId, environment?.environmentId, environment?.revision, environmentReady]);
  const executionKey = JSON.stringify([requestKey, scopeKey]);
  const revision = useMemo(() => ({ key: executionKey }), [executionKey]);
  const result = response?.key === executionKey ? response.result : null;

  useEffect(() => {
    if ((!workspaceAvailable || !dirty) && !environmentDirty) return;
    function beforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [workspaceAvailable, dirty, environmentDirty]);

  function navigate(target: WorkspaceSection, nextProject: string | null | undefined = projectId) {
    if (["tests", "regression", "chains", "openapi"].includes(target)) openedTools.current = true;
    setSection(target);
    window.history.replaceState(null, "", workspaceLocation(new URL(window.location.href), active?.type === "TEAM" ? active.id : undefined, nextProject ?? undefined, target));
    window.scrollTo(0, 0);
  }

  function switchWorkspace(workspace: WorkspaceSummary, target: WorkspaceSection = "projects") {
    if (active?.id === workspace.id) return;
    if ((dirty || environmentDirty || openedTools.current) && !window.confirm("Switch workspaces and discard this workspace’s temporary drafts and results?")) return;
    selectWorkspace(workspace, target);
  }

  function selectProject(nextId: string) {
    if (projectId === nextId) return true;
    if (environmentDirty && !window.confirm("Switch projects and discard unsaved environment edits?")) return false;
    setDirtyEnvironmentProject(undefined);
    if (saved?.location.projectId !== nextId) setSaved(null);
    setProjectId(nextId);
    return true;
  }

  function openProject(id: string) {
    if (selectProject(id)) navigate("request", id);
  }

  function newRequest(id: string) {
    if (!replaceDraft() || !selectProject(id)) return;
    setSaved(null);
    setSaveError("");
    setMethod("GET");
    setUrl("");
    setTimeoutValue(String(DEFAULT_TIMEOUT_MS));
    setQueries([]);
    setHeaders([]);
    setBodyText("");
    setAuthDraft(emptyAuth);
    setRequestSection("params");
    setImported(null);
    setResponse(null);
    initialKey.current = JSON.stringify(["GET", "", String(DEFAULT_TIMEOUT_MS), [], [], "", requestAuth(emptyAuth)]);
    navigate("request", id);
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

  function openSavedRequest(request: SavedRequest, projectId: string, target: WorkspaceSection = "request") {
    if (!request.method || request.url === null || request.timeoutMs === null || !request.config || !request.collectionId) return;
    if (!replaceDraft() || !selectProject(projectId)) return;
    const values = editorValues({ method: request.method, url: request.url, timeoutMs: request.timeoutMs, config: request.config });
    setMethod(values.method);
    setUrl(values.url);
    setTimeoutValue(values.timeout);
    setQueries(values.queries);
    setHeaders(values.headers);
    setBodyText(values.bodyText);
    setAuthDraft(values.auth);
    setRequestSection(request.config.auth.type !== "none" ? "auth" : values.bodyText ? "body" : "params");
    setImported(null);
    setResponse(null);
    setSaveError("");
    setSaved({
      location: { projectId, collectionId: request.collectionId, requestId: request.id, name: request.name, revision: request.revision },
      key: JSON.stringify([values.method, values.url, values.timeout, values.queries, values.headers, values.bodyText, requestAuth(values.auth)]),
      needsSecrets: request.config.needsSecrets,
    });
    navigate(target, projectId);
  }

  const openLinkedRequest = useRef(openSavedRequest);
  const linkedWorkspaceId = active?.id;
  useEffect(() => {
    if (!linkedWorkspaceId || !initialRequest) return;
    const controller = new AbortController();
    loadWorkspaceRequest(linkedWorkspaceId, initialRequest, controller.signal).then((request) => {
      if (!controller.signal.aborted) openLinkedRequest.current(request, initialRequest.projectId, initialSection);
    }).catch((problem: unknown) => {
      if (!controller.signal.aborted) setSaveError(problem instanceof Error ? problem.message : "Could not open the linked request.");
    });
    return () => controller.abort();
  }, [linkedWorkspaceId, initialRequest, initialSection]); // The initial request is resolved only on entry.

  function requestToSave() {
    return { key: requestKey, draft: serializeRequestDraft({ method, url, timeout, queries, headers, bodyText, auth: authDraft }) };
  }

  function saveRequest(update: boolean) {
    setSaveError("");
    if (!project) {
      navigate("projects", null);
      setProjectId(undefined);
      return;
    }
    if (!project.collections.length) {
      library.current?.collection(project);
      return;
    }
    try { library.current?.save(update); }
    catch (problem) {
      if (problem instanceof RequestDraftError && (problem.field === "body" || problem.field === "headers")) setRequestSection(problem.field);
      setSaveError(problem instanceof Error ? problem.message : "Could not save the request.");
    }
  }

  function setResult(nextResult: RequestExecutionResult) {
    setResponse({ key: executionKey, result: nextResult });
  }

  function showInvalid(message: string) {
    setResult({ kind: "invalid-request", message, durationMs: 0 });
  }

  function buildRequest(): HttpRequest {
    try {
      return buildRequestDraft({ method, url, timeout, queries, headers, bodyText, auth: authDraft });
    } catch (error) {
      if (error instanceof RequestDraftError && (error.field === "body" || error.field === "headers")) setRequestSection(error.field);
      throw error;
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || readOnly || !environmentReady) return;
    setResponse(null);

    let config: HttpRequest;
    try {
      config = buildRequest();
    } catch (error) {
      return showInvalid(error instanceof Error ? error.message : "Check the request configuration.");
    }

    setSending(true);
    try {
      setResult(await sendPlaygroundRequest(config, active?.id, environment));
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

  const selector = project ? <EnvironmentSelector catalog={environments} manage={() => navigate("environments")} /> : null;
  let previewUrl = url;
  try { previewUrl = withQueryParameters(url, queries); } catch { /* The request form reports malformed query references on submission. */ }

  const toolbar = <div className="space-y-2">
    <form id="studio-send-request" aria-label="Send a request" className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-md border border-line bg-panel p-2 sm:grid-cols-[6rem_minmax(0,1fr)_auto_auto]" onSubmit={send} noValidate>
    <MethodSelect value={method} onChange={setMethod} className="w-full" />
    <input aria-label="API URL" className="studio-control col-span-3 row-start-1 w-full font-mono sm:col-span-1 sm:row-auto" type="url"
      spellCheck={false} placeholder="Enter API URL" value={url} onChange={(event) => setUrl(event.target.value)} />
    <Button variant="primary" type="submit" disabled={sending || readOnly || !environmentReady} className="px-3">
      {sending ? <LoaderCircle size={15} aria-hidden="true" className="motion-safe:animate-spin" /> : <Send size={15} aria-hidden="true" />}
      {sending ? "Sending…" : "Send"}
    </Button>
    <ActionMenu label="Request options" actions={[
      { label: "Request timeout", run: () => setTimeoutOpen(true) },
      ...(!readOnly ? [{ label: "Add to Chain", run: addToChain }] : []),
    ]} />
    {chainError?.key === requestKey && <p role="alert" className="col-span-full px-1 text-xs text-negative">{chainError.message}</p>}
    </form>
    {selector}
    {timeoutOpen && <RequestTimeoutDialog timeout={timeout} onClose={() => setTimeoutOpen(false)} onSave={(value) => {
      setTimeoutValue(value);
      setTimeoutOpen(false);
    }} />}
    <EnvironmentUrlPreview template={previewUrl} catalog={environments} />
    <EnvironmentVariableFeedback templates={[previewUrl, bodyAllowed ? bodyText : "", ...headers.map((row) => row.value), authDraft.username, authDraft.value]} catalog={environments} />
  </div>;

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
    <span className="text-xs text-secondary">{saved ? dirty ? "Unsaved changes" : "Saved" : "Unsaved request"}</span>
    {saved?.needsSecrets && <span className="text-xs text-warning" title="Credentials stay in the current editor and are blank when reopened">Credentials are omitted from saved requests</span>}
    {!readOnly && <Button onClick={() => saveRequest(Boolean(saved))} disabled={Boolean(projectId && !project)} title={
      !project ? "Choose a project to save this draft" : !project.collections.length ? "Create a collection to save this draft" : undefined
    }><Save size={14} aria-hidden="true" /> {saved ? "Save changes" : "Save request"}</Button>}
    {!readOnly && saved && <ActionMenu label="Saved request options" actions={[{ label: "Save as new request", run: () => saveRequest(false) }]} />}
    {saveError && <p role="alert" className="basis-full text-xs text-negative">{saveError}</p>}
  </div> : null;

  const savedLibrary = <WorkspaceLibrary ref={library} catalog={catalog} project={project} active={saved?.location ?? null}
    readDraft={requestToSave} workspaceId={active?.id} canEdit={!readOnly && Boolean(active)} openRequest={openSavedRequest}
    openProject={openProject} newRequest={newRequest}
    savedRequest={(location, key, needsSecrets) => setSaved({ location, key, needsSecrets })}
    renamed={(scope, name, revision, previousRevision) => setSaved((current) =>
      current?.location.requestId === scope.requestId && current.location.revision === previousRevision
        ? { ...current, location: { ...current.location, name, revision } } : current)}
    removed={(scope) => {
      setSaved((current) => current && current.location.projectId === scope.projectId &&
        (!scope.collectionId || current.location.collectionId === scope.collectionId) &&
        (!scope.requestId || current.location.requestId === scope.requestId) ? null : current);
      if (!scope.collectionId && scope.projectId === projectId) {
        setProjectId(undefined);
        setDirtyEnvironmentProject(undefined);
        navigate("projects", null);
      }
    }} />;

  const switcher = <>
    <WorkspaceSwitcher active={active} workspaces={workspaces} onSelect={(id) => {
      const workspace = workspaces.find((item) => item.id === id);
      if (workspace) switchWorkspace(workspace);
    }} onCreate={(workspace) => { onCreate(workspace); switchWorkspace(workspace, "settings"); }} />
  </>;

  return <PlaygroundWorkspace user={user} development={development} section={section} onNavigate={navigate} toolbar={toolbar} library={savedLibrary} requestActions={requestActions}
    workspaceSwitcher={switcher} readOnly={readOnly} team={active?.type === "TEAM"} projectName={project?.name} workspaceName={active?.name}
    requestName={saved?.location.name} collectionName={project?.collections.find(({ id }) => id === saved?.location.collectionId)?.name}
    notice={switchError ? <Notice tone="error" action={<Button disabled={refreshing} onClick={refreshWorkspaces}>Retry</Button>}>{switchError}</Notice>
      : unavailableProject ? <Notice tone="error" action={<Button onClick={() => { setProjectId(undefined); navigate("projects", null); }}>View projects</Button>}>The requested project is unavailable in this workspace.</Notice>
      : null}
    sandboxOrigin={SANDBOX_ORIGIN} latest={latest} panels={{
    projects: <ProjectsPage catalog={catalog} activeProject={project?.id} canEdit={!readOnly && Boolean(active)} actions={library} openProject={openProject} />,
    request: <SplitPanels request={requestPanel} response={<WorkspaceResponse result={result} busy={sending} canSend={development && !readOnly && environmentReady} />} />,
    openapi: <OpenApiImport onApply={applyOperation} onReview={navigate} />,
    tests: <PlaygroundTests key={imported?.revision ?? 0} auth={auth} imported={imported?.operation} workspaceId={active?.id} readOnly={readOnly} environment={environment} environmentReady={environmentReady}
      buildRequest={buildRequest} bodyText={bodyAllowed ? bodyText : ""} requestKey={executionKey}
      registrationDefaults={!imported && method === "POST" && url.trim().split(/[?#]/, 1)[0] === registrationUrl} />,
    chains: <div className="lg:flex lg:h-full lg:min-h-0 lg:flex-col">
      {selector && <div className="mb-3 shrink-0">{selector}</div>}
      <div className="lg:min-h-0 lg:flex-1"><PlaygroundWorkflow ref={workflow} workspaceId={active?.id} readOnly={readOnly || !environmentReady} environment={environment} scopeKey={scopeKey} /></div>
    </div>,
    regression: <PlaygroundRegression response={result?.kind === "response" ? result : undefined} revision={revision}
      workspaceId={active?.id} readOnly={readOnly || !environmentReady} environment={environment} scopeKey={scopeKey}
      exampleLoaded={method === "GET" && url.trim() === REGRESSION_EXAMPLE_URL} buildRequest={buildRequest} onLoadExample={loadRegressionExample} />,
    environments: <EnvironmentPanel key={project?.id ?? "none"} workspaceId={active?.id} projectId={project?.id} projectName={project?.name}
      projectCount={catalog.projects?.length} projectLoading={catalog.pending && !catalog.projects} projectError={catalog.error}
      chooseProject={() => navigate("projects")} createProject={!readOnly && active ? () => library.current?.project() : undefined} retryProjects={catalog.refresh}
      catalog={environments} readOnly={readOnly} onDirty={(dirty) => setDirtyEnvironmentProject((previous) =>
        dirty ? project?.id : previous === project?.id ? undefined : previous)} />,
    settings: active?.type === "TEAM" ? <TeamSettings workspace={active} changed={refreshWorkspaces} exited={onExit} /> : null,
  }} />;
}
