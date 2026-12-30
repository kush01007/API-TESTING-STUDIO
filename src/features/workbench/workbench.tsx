/** Purpose: Connects the approved workbench to authenticated workspace projects and request drafts. */

"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Activity, ArrowRight, Braces, CalendarClock, ChartColumnIncreasing, ChevronRight, CircleHelp, FlaskConical, GitBranch, Globe2, History, LayoutGrid, Moon, PanelLeftOpen, Plus, Settings2, ShieldCheck, Sparkles, Sun, Upload, Waypoints, Workflow } from "lucide-react";
import type { ScheduleTarget } from "@/features/workspace/schedule-data";
import type { AssistantAttachment, ReferenceKind } from "@/ai/assistant-data";
import { AccountSettings } from "@/features/account/account-settings";

import type { CiSetup } from "./ci-settings";
import { AccountMenu } from "@/features/account/account-menu";
import { Button, Dropdown, LoadingState, Notice, SuccessFeedback } from "@/features/playground/workspace-controls";
import { chooseTheme, currentTheme, subscribeToTheme, type ThemePreference } from "@/features/playground/workspace-theme";
import { buildRequestDraft, exampleBody, newRequestDraft, registrationUrl, RequestDraftError, serializeRequestDraft, type RequestDraft } from "@/features/playground/request-draft";
import type { WorkflowDraftActions } from "./workflow-view";
import { REGRESSION_EXAMPLE_URL } from "@/features/playground/playground-regression";
import { importedRequestValues } from "@/lib/imports/imported-request-values";




import { AssistantEntryContext, type AssistantEntry } from "./assistant-entry";

import { ScheduleEntryContext } from "./schedule-entry";


import { NotificationBell, NotificationCenter } from "./notification-center";
import type { AlertEvent, AlertTarget } from "@/features/workspace/notification-data";
import { MonitorEntryContext } from "./monitor-entry";
import { CodeViewer } from "@/features/playground/workspace-code";
import { emptyHistoryFilters, type HistoryFilterState } from "@/features/workspace/history-navigation";
import { HTTP_METHODS } from "@/features/playground/playground-config";
import { EnvironmentPanel, EnvironmentSelector } from "@/features/workspace/environment-panel";
import { executePlaygroundRequest, historyHeaders } from "@/features/playground/playground-request-client";
import { beginExecution } from "@/features/playground/execution-client";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { moveCatalogResources, previewCopies, useProjectCatalog } from "@/features/workspace/project-catalog";
import { useProjectEnvironments } from "@/features/workspace/environment-client";
import { teamRequest, WorkspaceRequestError } from "@/features/workspace/team-client";
import { canEditWorkspace, type WorkspaceSummary } from "@/features/workspace/team-data";
import { nameOf, type CollectionSummary, type ProjectSummary, type SavedRequest } from "@/features/workspace/workspace-data";
import { WorkspaceDialog, type WorkspaceDialogConfig } from "@/features/workspace/workspace-library";
import { workspaceLocation, type HistorySection, type WorkspaceSection } from "@/features/workspace/workspace-location";
import { loadWorkspaceRequest, locateWorkspaceRequest, operateWorkspaceResources, renameWorkspaceRequest, writeWorkspaceRequest } from "@/features/workspace/workspace-request-client";
import { ActionButton, Blank, Dialog, Divider, ToastStack, useToasts, type NameEditor } from "./controls";
import { defaultAutoSave, useAutoSave, validAutoSave } from "./auto-save";
import { AutoSaveSettings } from "./auto-save-settings";
import { EditorTabs, Explorer, type ExplorerNaming, type ExplorerResourceRef } from "./explorer";
import { useLayoutPreference, useUnsavedPage, within } from "./layout";
import { explorerFolderPath } from "./explorer-tree";
import { WorkbenchProjects } from "./workbench-projects";
import { isRequestTool, WorkbenchRequestTools } from "./request-tools";
import { RequestEditor } from "./request-editor";
import { AgentContext, AgentDialogs, useAgents } from "./local-agents";



import { ContractButton, ContractsContext, type ContractEntry } from "./contract-entry";
import { RequestUtilityPanel, type UtilityTab } from "./request-utility";
import { catalogRequestLocation, requestFolder, saveLocatedRequest } from "./request-location";
import { useSavedTabRestore } from "./saved-tab-restore";
import { accountChange, checkAccountState, clearRecovery, clearWorkspaceState, saveRecovery } from "./draft-storage";
import { recoverySnapshot } from "./draft-recovery";
import type { MenuAction } from "./action-menu";
import type { EditorIssue, PanelLayout } from "./request-panels";
import { changeDraft, draftKey, editorSessions, isDirty, receiveReply, renamePersistedTab, reorderRequestTabs, replyIsStale, restoreSafeDrafts, safeDraftReferences, saveSnapshot, tabFromSaved, type RequestTab } from "./request-tabs";
import "./workbench.css";

type User = Parameters<typeof AccountMenu>[0]["user"];
type WorkbenchSection = WorkspaceSection | HistorySection | "assertions" | "account" | "schedules" | "monitoring" | "contracts";
type Settings = Pick<Parameters<typeof AccountSettings>[0], "account" | "googleEnabled" | "notice">;
type Entry = {
  user: User; development: boolean; initialWorkspaces: WorkspaceSummary[]; initialWorkspace?: WorkspaceSummary;
  externalWorkspaces: string[]; publicExternalExecution: boolean; redirectLimit: number;
  initialProjectId?: string; initialSection: WorkbenchSection; initialError: string;
  initialRun?: string; ciSetup?: CiSetup;
  account: Settings["account"] | null; googleEnabled: boolean; notice: string;
};
type Choice = { title: string; description: string; saveLabel: string; ids: string[]; finish: () => void };
type Naming = (ExplorerNaming | { kind: "project"; id: string }) & { value: string };
type Resource = "projects" | "collections" | "requests";
type ExplorerFolderModel = Omit<CollectionSummary, "requests" | "children"> & {
  requests: { id: string; draft: { name: string; method: string | null; url?: string; incomplete?: boolean; pending?: boolean } }[];
  children: ExplorerFolderModel[];
};

function PanelLoading() {
  return <div className="dp-blank"><LoadingState>Loading panel…</LoadingState></div>;
}

const ManagementView = dynamic(() => import("./management-view").then((module) => module.ManagementView), { loading: PanelLoading });
const PlaygroundWorkflow = dynamic(() => import("./workflow-view").then((module) => module.PlaygroundWorkflow), { loading: PanelLoading });
const OpenApiImport = dynamic(() => import("./openapi-import").then((module) => module.OpenApiImport), { loading: PanelLoading });
const SourceImport = dynamic(() => import("./source-import").then((module) => module.SourceImport), { loading: PanelLoading });
const PostmanImport = dynamic(() => import("./postman-import").then((module) => module.PostmanImport), { loading: PanelLoading });
const CurlImport = dynamic(() => import("./curl-import").then((module) => module.CurlImport), { loading: PanelLoading });
const AiTesting = dynamic(() => import("./ai-testing").then((module) => module.AiTesting), { loading: PanelLoading });
const AssistantPanel = dynamic(() => import("./assistant-panel").then((module) => module.AssistantPanel), { loading: PanelLoading });
const SchedulesView = dynamic(() => import("./schedules-view").then((module) => module.SchedulesView), { loading: PanelLoading });
const MonitoringView = dynamic(() => import("./monitoring-view").then((module) => module.MonitoringView), { loading: PanelLoading });
const HistoryView = dynamic(() => import("./history-view").then((module) => module.HistoryView), { loading: PanelLoading });
const AnalyticsView = dynamic(() => import("./analytics-view").then((module) => module.AnalyticsView), { loading: PanelLoading });
const ContractsView = dynamic(() => import("./contracts-view").then((module) => module.ContractsView), { loading: PanelLoading });

function flattenCollections(folders: ProjectSummary["collections"]): ProjectSummary["collections"] {
  return folders.flatMap((folder) => [folder, ...flattenCollections(folder.children)]);
}
function allCollections(project: ProjectSummary) { return flattenCollections(project.collections); }
function collectionPathOptions(folders: CollectionSummary[], prefix = ""): { id: string; name: string }[] {
  return folders.flatMap((folder) => {
    const name = prefix ? `${prefix} / ${folder.name}` : folder.name;
    return [{ id: folder.id, name }, ...collectionPathOptions(folder.children, name)];
  });
}

const themeOptions = [
  { value: "system", label: "System", content: <span className="dp-theme-label"><Sun size={14} aria-hidden="true" /> <span>System</span></span> },
  { value: "light", label: "Light", content: <span className="dp-theme-label"><Sun size={14} aria-hidden="true" /> <span>Light</span></span> },
  { value: "dark", label: "Dark", content: <span className="dp-theme-label"><Moon size={14} aria-hidden="true" /> <span>Dark</span></span> },
] as const;
const nav = [
  { id: "projects", label: "Projects", icon: LayoutGrid },
  { id: "request", label: "APIs", icon: Braces },
  { id: "tests", label: "Testing", icon: FlaskConical },
  { id: "chains", label: "Workflows", icon: Workflow },
  { id: "schedules", label: "Schedules", icon: CalendarClock },
  { id: "monitoring", label: "Monitoring", icon: Activity },
  { id: "history", label: "History", icon: History },
  { id: "analytics", label: "Analytics", icon: ChartColumnIncreasing },
  { id: "environments", label: "Environments", short: "Envs", icon: Globe2 },
  { id: "openapi", label: "Import", icon: Upload },
  { id: "settings", label: "Manage", icon: Settings2 },
] as const;

function authorizationLost(error: unknown) { return error instanceof WorkspaceRequestError && [401, 403].includes(error.status); }
function message(error: unknown, fallback: string) { return error instanceof Error ? error.message : fallback; }

export function Workbench(props: Entry) {
  const [name, setName] = useState(props.user.name);
  const [workspaces, setWorkspaces] = useState(props.initialWorkspaces);
  const [selected, setSelected] = useState(props.initialWorkspace?.id);
  const [landing, setLanding] = useState<{ id: string; project?: string; notice?: string }>();
  const [error, setError] = useState(props.initialError);
  const refreshing = useRef(false);
  const selectedRef = useRef(selected);
  const workspace = workspaces.find(({ id }) => id === selected);
  const locationKey = "studio.workbench:" + props.user.id + ".lastLocation";
  useEffect(() => { checkAccountState(props.user.id); }, [props.user.id]);
  useEffect(() => {
    const refreshAccount = (event: StorageEvent) => {
      if (event.key === accountChange) window.location.reload();
    };
    const revalidate = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    window.addEventListener("storage", refreshAccount);
    window.addEventListener("pageshow", revalidate);
    return () => {
      window.removeEventListener("storage", refreshAccount);
      window.removeEventListener("pageshow", revalidate);
    };
  }, []);

  useEffect(() => {
    if (props.initialError || location.search || location.hash) return;
    try {
      const last = JSON.parse(localStorage.getItem(locationKey) ?? "null");
      if (!props.initialWorkspaces.some(({ id }) => id === last?.workspace)) return;
      const project = typeof last.project === "string" && /^[a-f0-9-]{36}$/i.test(last.project) ? last.project : undefined;
      queueMicrotask(() => {
        if (location.search || location.hash) return;
        selectedRef.current = last.workspace;
        setSelected(last.workspace);
        setLanding({ id: last.workspace, project });
        history.replaceState(null, "", workspaceLocation(new URL(location.href), last.workspace, project, project ? "request" : "projects"));
      });
    } catch { /* The server-selected workspace remains available. */ }
  }, [locationKey, props.initialWorkspaces, props.initialError]);
  async function refresh() {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const { workspaces } = await teamRequest<{ workspaces: WorkspaceSummary[] }>("teams");
      setWorkspaces(workspaces);
      const current = selectedRef.current;
      const removed = Boolean(current && !workspaces.some(({ id }) => id === current));
      if (removed) void clearWorkspaceState(`studio.workbench:${props.user.id}:${current}:`);
      if (!current || removed) {
        selectedRef.current = workspaces.find(({ type }) => type === "PERSONAL")?.id;
        setSelected(selectedRef.current);
      }
      setError(removed ? "Access to the selected workspace was removed." : "");
    } catch (problem) {
      if (authorizationLost(problem)) {
        setWorkspaces([]);
        void clearWorkspaceState(`studio.workbench:${props.user.id}:`);
        if (problem instanceof WorkspaceRequestError && problem.status === 401) window.location.replace("/login?return=workbench");
      }
      setError(message(problem, "Could not load your workspaces."));
    } finally { refreshing.current = false; }
  }

  function choose(id: string, project?: string, notice?: string) {
    selectedRef.current = id;
    setLanding({ id, project, notice });
    setSelected(id);
    setError("");
    history.replaceState(null, "", workspaceLocation(new URL(location.href), id, project, project ? "request" : "projects"));
  }

  useEffect(() => {
    const revalidate = () => { void refresh(); };
    window.addEventListener("focus", revalidate);
    return () => window.removeEventListener("focus", revalidate);
  });

  return <ScopedWorkbench key={props.user.id + ":" + (selected ?? "unavailable") + ":" + workspace?.role} user={{ ...props.user, name }} account={props.account ? { ...props.account, name } : null} googleEnabled={props.googleEnabled} accountNotice={props.notice} updateName={setName} development={props.development}
    externalExecution={Boolean(selected && (props.publicExternalExecution || props.externalWorkspaces.includes(selected)))} redirectLimit={props.redirectLimit}
    workspace={workspace} workspaces={workspaces} initialProjectId={landing?.id === selected && landing ? landing.project : selected === props.initialWorkspace?.id && workspace?.role === props.initialWorkspace?.role ? props.initialProjectId : undefined}
    initialSection={landing && landing.id === selected ? landing.project ? "request" : "projects" : selected === props.initialWorkspace?.id && workspace?.role === props.initialWorkspace?.role ? props.initialSection : "projects"}
    initialNotice={landing?.id === selected ? landing?.notice : undefined}
    workspaceError={error} refreshWorkspaces={() => { void refresh(); }} chooseWorkspace={choose}
    initialRun={selected === props.initialWorkspace?.id ? props.initialRun : undefined} ciSetup={selected === props.initialWorkspace?.id ? props.ciSetup : undefined}
    createdWorkspace={(item, notice) => { setWorkspaces((before) => [...before, item]); choose(item.id, undefined, notice); }} />;
}

function ScopedWorkbench({ user, account, googleEnabled, accountNotice, updateName, development, externalExecution, redirectLimit,
  workspace, workspaces, initialProjectId, initialSection, workspaceError, refreshWorkspaces, chooseWorkspace, createdWorkspace, initialRun, ciSetup, initialNotice }: {
  user: User; account: Settings["account"] | null; googleEnabled: boolean; accountNotice: string; updateName: (name: string) => void; development: boolean;
  externalExecution: boolean; redirectLimit: number;
  workspace?: WorkspaceSummary; workspaces: WorkspaceSummary[]; initialProjectId?: string; initialSection: WorkbenchSection;
  initialRun?: string; ciSetup?: CiSetup;
  workspaceError: string; refreshWorkspaces: () => void; chooseWorkspace: (id: string, project?: string) => void; createdWorkspace: (workspace: WorkspaceSummary, notice?: string) => void;
  initialNotice?: string;
}) {
  const router = useRouter();
  const shell = useRef<HTMLDivElement>(null);
  const theme = useSyncExternalStore(subscribeToTheme, currentTheme, () => "system" as ThemePreference);
  const workspaceId = workspace?.id;
  const catalog = useProjectCatalog(workspaceId, Boolean(workspaceId));
  const canEdit = Boolean(workspace && canEditWorkspace(workspace.role) && (!catalog.role || canEditWorkspace(catalog.role)));
  const cloudAvailable = development || externalExecution;
  const [section, setSection] = useState<WorkbenchSection>(initialSection);
  const [contractEntry, setContractEntry] = useState<ContractEntry>();
  const [alertTarget, setAlertTarget] = useState<AlertTarget>();
  const [linkedSchedule, setLinkedSchedule] = useState("");
  const [importSource, setImportSource] = useState<"openapi" | "postman" | "curl" | "source">("openapi");
  const [githubReturn, setGithubReturn] = useState(false);
  const toasts = useToasts();
  const notify = toasts.notify;
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("source") === "github" || params.get("source") === "github-error") {
      if (params.get("source") === "github-error") notify("GitHub authorization failed. Reconnect and check the app installation.", "error");
      setGithubReturn(true);
      setImportSource("source");
      params.delete("source");
      history.replaceState(null, "", "/?" + params);
    }
  }, [notify]);
  const [aiEntries, setAiEntries] = useState<Record<string, number>>({});
  const [assistant, setAssistant] = useState<{ projectId: string; open: boolean; entry?: AssistantEntry }>();
  const [assistantReference, setAssistantReference] = useState<{ name: string; key: string; evidence?: unknown; error?: string }>();
  const [analyticsOpened, setAnalyticsOpened] = useState(initialSection === "analytics");
  const [historySeed, setHistorySeed] = useState(0);
  const [assistantRun, setAssistantRun] = useState<string>();
  const [scheduleTarget, setScheduleTarget] = useState<{ projectId: string; target: ScheduleTarget }>();
  const [monitorTarget, setMonitorTarget] = useState<{ projectId: string; request: { id: string; name: string } }>();
  const [historyFilters, setHistoryFilters] = useState<HistoryFilterState>();
  const [projectId, setProjectId] = useState(initialProjectId);
  const [projectPreview, setProjectPreview] = useState<ProjectSummary>();
  const [deniedAt, setDeniedAt] = useState<number>();
  const scopeBlocked = !workspaceId || catalog.denied || (deniedAt !== undefined && catalog.revision <= deniedAt);
  const project = scopeBlocked ? undefined : catalog.projects?.find(({ id }) => id === projectId);
  const revalidateMembership = useEffectEvent(refreshWorkspaces);
  useEffect(() => {
    if (!workspaceId || catalog.pending) return;
    const prefix = `studio.workbench:${user.id}:${workspaceId}:`;
    if (catalog.denied) void clearWorkspaceState(prefix);
    else if (catalog.role && !canEditWorkspace(catalog.role)) void clearRecovery(prefix);
    if (catalog.denied || (catalog.role && catalog.role !== workspace?.role)) revalidateMembership();
    else if (catalog.projects && projectId && !project) void clearWorkspaceState(prefix + projectId + ".");
  }, [catalog.denied, catalog.pending, catalog.role, catalog.projects, workspaceId, user.id, workspace?.role, projectId, project]);
  const environments = useProjectEnvironments(workspaceId, scopeBlocked ? undefined : projectId);
  const scopedEnvironment = project && environments.active ? { projectId: project.id, environmentId: environments.active.id, revision: environments.active.updatedAt } : undefined;
  const [visitedWorkflows, setVisitedWorkflows] = useState(() => new Set(initialSection === "chains" && initialProjectId ? [initialProjectId] : []));
  const [visitedImports, setVisitedImports] = useState(() => new Set(initialSection === "openapi" && initialProjectId ? [initialProjectId] : []));
  const pendingSteps = useRef(new Map<string, Parameters<WorkflowDraftActions["appendRequest"]>[]>());
  const [visitedTools, setVisitedTools] = useState<Set<string>>(() => new Set());
  const chains = useRef(new Map<string, WorkflowDraftActions>());
  const agents = useAgents(workspaceId, projectId, `workbench:${user.id}:${workspaceId ?? "none"}:${projectId ?? "none"}`,
    ["settings", "request", "tests", "assertions", "regression", "chains"].includes(section), notify);
  const executionAvailable = agents.ready && (agents.local || cloudAvailable);
  const environmentKey = (agents.local ? agents.selection + "/" : "") + (environments.summary ? `${environments.summary.id}/${environments.summary.updatedAt}` : "");
  const [tabs, setTabs] = useState<RequestTab[]>([]);
  const [active, setActive] = useState<Record<string, string | undefined>>({});
  const [activeVersion, setActiveVersion] = useState(0);
  const [createdFolder, setCreatedFolder] = useState<{ projectId: string; id: string }>();
  const activeRef = useRef(active);
  activeRef.current = active;
  const [browseFolders, setBrowseFolders] = useState<Record<string, string | undefined>>({});
  const [managementOpened, setManagementOpened] = useState(initialSection === "settings" || initialSection === "account");
  const [showInvitations, setShowInvitations] = useState(false);
  const [teamDirty, setTeamDirty] = useState(false);
  const [profileDirty, setProfileDirty] = useState(false);
  const [environmentDirty, setEnvironmentDirty] = useState(false);
  const [environmentSaving, setEnvironmentSaving] = useState(false);
  const [importedTabs, setImportedTabs] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [resourceClipboard, setResourceClipboard] = useState<{ workspaceId: string; projectId: string; mode: "move" | "copy"; resources: ExplorerResourceRef[] }>();
  const layoutScope = `workbench:${user.id}:${workspaceId ?? "none"}:${projectId ?? "none"}`;
  const [collapsedIds, setCollapsedIds] = useLayoutPreference("collapsedFolders", [],
    (value) => Array.isArray(value) && value.length <= 500 && value.every((id) => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id)),
    layoutScope);
  const collapsed = useMemo(() => new Set(collapsedIds), [collapsedIds]);
  function setCollapsed(update: Set<string> | ((before: Set<string>) => Set<string>)) {
    const next = typeof update === "function" ? update(new Set(collapsedIds)) : update;
    if (next.size !== collapsedIds.length || collapsedIds.some((id) => !next.has(id))) setCollapsedIds([...next]);
  }
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [explorerMode, setExplorerMode] = useLayoutPreference("explorer", "auto", (value) => value === "auto" || value === "closed", layoutScope);
  const [explorerWidth, setExplorerWidth] = useLayoutPreference("explorerWidth", 256, (value) => within(value, 238, 350), layoutScope);
  const [split, setSplit] = useLayoutPreference("split", 45, (value) => within(value, 20, 75), layoutScope);
  const [layoutPref, setLayoutPref] = useLayoutPreference("panels", "split", (value) => value === "split" || value === "request-collapsed" || value === "response-collapsed", layoutScope);
  const [autoSave, setAutoSave] = useLayoutPreference("autoSave", defaultAutoSave, validAutoSave, "workbench:" + user.id);
  const [maximized, setMaximized] = useState<"request-max" | "response-max">();
  const [utility, setUtility] = useState<UtilityTab | null>(null);
  const [issues, setIssues] = useState<Record<string, EditorIssue | undefined>>({});
  const [titleEdit, setTitleEdit] = useState<{ id: string; value: string }>();
  const [naming, setNaming] = useState<Naming>();
  const [dialog, setDialog] = useState<{ config: WorkspaceDialogConfig; project?: ProjectSummary; folder?: string; collectionOptions?: { id: string; name: string }[] }>();
  const [choice, setChoice] = useState<Choice>();
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(new Set<string>());
  const [writing, setWriting] = useState(false);
  const [autoWriting, setAutoWriting] = useState(false);
  const [savingRequest, setSavingRequest] = useState<string>();
  const [loading, setLoading] = useState<string>();
  useEffect(() => { if (initialNotice) notify(initialNotice, initialNotice.includes("could not") ? "warning" : "success"); }, [initialNotice, notify]);
  useEffect(() => {
    if (!project || !workspaceId) return;
    const key = "studio.workbench:" + user.id + ".recentProjects";
    try {
      localStorage.setItem("studio.workbench:" + user.id + ".lastLocation", JSON.stringify({ workspace: workspaceId, project: project.id }));
      const prior = JSON.parse(sessionStorage.getItem(key) ?? "[]");
      const ids = Array.isArray(prior) ? prior.filter((id) => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id) && id !== project.id) : [];
      sessionStorage.setItem(key, JSON.stringify([project.id, ...ids].slice(0, 8)));
    } catch { /* The current project is still available without session storage. */ }
  }, [project, workspaceId, user.id]);
  const operation = useRef<"foreground" | "background" | undefined>(undefined);
  const queuedOpen = useRef<{ id: string; projectId: string; source: "editor" | "explorer" } | undefined>(undefined);
  const openRef = useRef<(id: string, source: "editor" | "explorer", projectId: string) => void>(undefined);
  const sends = useRef(new Map<string, ReturnType<typeof beginExecution>>());
  const openRead = useRef<AbortController | undefined>(undefined);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const activeSends = sends.current;
    return () => { mounted.current = false; openRead.current?.abort(); activeSends.forEach((send) => send.abort()); };
  }, []);

  const accessible = useMemo(() => tabs.flatMap((tab) => {
    if (scopeBlocked || !workspaceId) return [];
    const owner = catalog.projects?.find(({ id }) => id === tab.projectId);
    if (!owner) return [];
    if (!tab.savedId) return [tab];
    const location = catalogRequestLocation(owner, tab.savedId);
    if (location === undefined) return canEdit && isDirty(tab) ? [tab] : [];
    const folderId = location ?? undefined;
    return [folderId === tab.folderId ? tab : { ...tab, folderId }];
  }), [tabs, scopeBlocked, workspaceId, catalog.projects, canEdit]);
  const currentTabs = useMemo(() => accessible.filter((tab) => tab.projectId === project?.id), [accessible, project?.id]);
  const activeId = project && active[project.id];
  const current = currentTabs.find(({ id }) => id === activeId) ?? (activeId ? currentTabs.at(-1) : undefined);
  const toolInstance = section !== "request" && isRequestTool(section) ? current?.instance : undefined;
  useEffect(() => {
    if (toolInstance) setVisitedTools((before) => before.has(toolInstance) ? before : new Set([...before, toolInstance]));
  }, [toolInstance]);
  const folderPath = project ? explorerFolderPath(project.collections, current
    ? current.savedId ? requestFolder(project.collections, current.savedId) : current.folderId
    : browseFolders[project.id]) : [];
  const breadcrumbFolder = folderPath.at(-1);
  const breadcrumbRequests = (breadcrumbFolder?.requests ?? project?.requests ?? [])
    .filter(({ id, pending }) => id !== current?.savedId && !pending);
  const nameDirty = titleEdit && tabs.some((tab) => tab.id === titleEdit.id && tab.name !== titleEdit.value);
  const modified = tabs.filter((tab) => isDirty(tab) || (titleEdit?.id === tab.id && titleEdit.value !== tab.name));
  const namingDirty = Boolean(naming && naming.value);
  function report(text: string, error = false, undo?: () => void) {
    toasts.notify(text, error ? "error" : "success", undo);
  }
  function onFailure(problem: unknown) {
    if (authorizationLost(problem)) {
      setDeniedAt(catalog.revision); openRead.current?.abort(); setLoading(undefined);
      catalog.refresh(); refreshWorkspaces();
    }
    else if (problem instanceof WorkspaceRequestError && (problem.status === 404 || problem.code === "request-revision-conflict")) catalog.refresh();
  }
  function scoped<T>(resource: string, method: string, body?: object) {
    if (!workspaceId || !canEdit) return Promise.reject(new Error("An editor role is required."));
    return teamRequest<T>(resource, method, body, undefined, workspaceId);
  }
  async function write<T>(run: () => Promise<T>, background = false) {
    if (!canEdit || operation.current) throw new Error("A workspace change is already in progress or editing is unavailable.");
    operation.current = background ? "background" : "foreground";
    const showProgress = background ? setAutoWriting : setWriting;
    showProgress(true);
    try { return await run(); }
    catch (error) { onFailure(error); throw error; }
    finally {
      operation.current = undefined;
      showProgress(false);
      const pending = queuedOpen.current;
      queuedOpen.current = undefined;
      if (pending && mounted.current) openRef.current?.(pending.id, pending.source, pending.projectId);
    }
  }

  function go(view: WorkbenchSection, id = project?.id ?? projectId) {
    if (naming && operation.current === "foreground") { report("Wait for the name change to finish, then try again."); return false; }
    if (id !== project?.id && environmentSaving) { report("Wait for the environment save to finish.", true); return false; }
    if (id !== project?.id && environmentDirty && !window.confirm("Discard unsaved changes to the current environment?")) return false;
    if (namingDirty && !window.confirm("Discard the unsubmitted Explorer name?")) return false;
    if (id !== project?.id) setEnvironmentDirty(false);
    queuedOpen.current = undefined;
    openRead.current?.abort();
    setLoading(undefined);
    if (id && (view === "chains" || view === "openapi")) {
      const visit = view === "chains" ? setVisitedWorkflows : setVisitedImports;
      visit((before) => before.has(id) ? before : new Set([...before, id]));
    }
    if (view === "settings" || view === "account") setManagementOpened(true);
    if (view === "analytics") setAnalyticsOpened(true);
      setLinkedSchedule("");
      if (view !== "settings") setAlertTarget(undefined);
    if (view !== "contracts") setContractEntry(undefined);
    setCreatedFolder(undefined); setProjectId(id); setSection(view); setSearch(""); setNaming(undefined); setDrawerOpen(false);
    history.replaceState(null, "", workspaceLocation(new URL(location.href), workspaceId, id, view));
    return true;
  }

  function closeUtility() {
    setUtility(null);
    requestAnimationFrame(() => {
      const responseTools = shell.current?.querySelector<HTMLButtonElement>('button[aria-label="Response tools"]');
      const selectedTool = shell.current?.querySelector<HTMLButtonElement>('nav[aria-label="Request tools"] button[aria-current="page"]');
      (responseTools?.getClientRects().length ? responseTools : selectedTool)?.focus({ preventScroll: true });
    });
  }

  function onToolAccessError(status: number) {
    if (!mounted.current) return;
    onFailure(new WorkspaceRequestError("", status));
    if (status === 404) refreshWorkspaces();
  }

  function appendStep(projectId: string, step: Parameters<WorkflowDraftActions["appendRequest"]>) {
    const chain = chains.current.get(projectId);
    if (chain) chain.appendRequest(...step);
    else pendingSteps.current.set(projectId, [...(pendingSteps.current.get(projectId) ?? []), step]);
  }

  function addToChain() {
    if (!project || !current || !canEdit || operation.current) return;
    try {
      const request = buildRequestDraft(current.draft);
      if (go("chains")) appendStep(project.id, [request, current.name]);
    } catch (error) {
      invalid(current, error);
      if (error instanceof RequestDraftError) go("request");
    }
  }

  function loadRegressionExample() {
    if (!project || !canEdit || operation.current) return false;
    const example = currentTabs.find((tab) => !tab.savedId && tab.draft.method === "GET" && tab.draft.url === REGRESSION_EXAMPLE_URL);
    if (example) activate(example);
    else startDraft("Sandbox regression", { ...newRequestDraft(), url: REGRESSION_EXAMPLE_URL });
    go("regression");
    return true;
  }

  function activate(tab: RequestTab, source: "editor" | "explorer" | "restore" = "editor") {
    const next = { ...activeRef.current, [tab.projectId]: tab.id };
    activeRef.current = next;
    setActive(next);
    if (source !== "restore") { setCreatedFolder(undefined); setActiveVersion((version) => version + 1); }
    if (source === "explorer") return;
    setSearch("");
    if (source === "restore" || !tab.savedId) return;
    const owner = catalog.projects?.find(({ id }) => id === tab.projectId);
    if (owner) revealFolder(owner, requestFolder(owner.collections, tab.savedId));
  }
  function put(tab: RequestTab, source?: "editor" | "explorer") {
    const opened = { ...tab, ...editorSessions() };
    setTabs((before) => before.some(({ id }) => id === tab.id) ? before : [...before, opened]);
    activate(tab, source);
  }
  function patch(id: string, apply: (tab: RequestTab) => RequestTab) {
    setTabs((before) => before.map((item) => item.id === id ? apply(item) : item));
  }
  async function open(id: string, owner = project, source: "editor" | "explorer" = "editor") {
    if (!owner || !workspaceId || scopeBlocked) return;
    if (operation.current === "foreground") { queuedOpen.current = { id, projectId: owner.id, source }; return; }
    const existing = accessible.find((tab) => tab.projectId === owner.id && (tab.id === id || tab.savedId === id));
    if (existing) { openRead.current?.abort(); setLoading(undefined); activate(existing, source); setDrawerOpen(false); return; }
    if (openRead.current && !openRead.current.signal.aborted && loading === id) return;
    openRead.current?.abort();
    const controller = new AbortController();
    openRead.current = controller;
    setLoading(id);
    try {
      const saved = await locateWorkspaceRequest(workspaceId, owner.id, id, controller.signal);
      if (!controller.signal.aborted && mounted.current) { put(tabFromSaved(owner.id, saved), source); setDrawerOpen(false); }
    } catch (problem) {
      if (!controller.signal.aborted) { onFailure(problem); report(message(problem, "Could not open the request. Select it again to retry."), true); }
    } finally {
      if (openRead.current === controller) { openRead.current = undefined; setLoading(undefined); }
    }
  }
  openRef.current = (id, source, ownerId) => { if (project?.id === ownerId) void open(id, project, source); };

  const restoredDrafts = useRef(new Set<string>());
  const draftScope = project && workspaceId && canEdit && catalog.role && !catalog.denied ? `studio.workbench:${user.id}:${workspaceId}:${project.id}.templates` : undefined;
  const restore = useSavedTabRestore({
    accountId: user.id, workspaceId, projectId: project?.id, catalogPending: catalog.pending, draftScope,
    open: { ids: currentTabs.flatMap(({ savedId }) => savedId ? [savedId] : []), activeId: current?.savedId },
    onRestore: (restored, activeId, conflict) => {
      if (conflict) report("The saved request changed. Studio opened the latest version.", true);
      if (restored.some((tab) => tab.recovered)) report("Draft restored. Review it before saving.");
      if (draftScope && project && !restoredDrafts.current.has(draftScope)) {
        restoredDrafts.current.add(draftScope);
        try {
          const templates = restoreSafeDrafts(JSON.parse(sessionStorage.getItem(draftScope) ?? "[]"), project.id);
          if (!restored.some((tab) => tab.recovered)) restored = [...restored, ...templates];
          sessionStorage.removeItem(draftScope);
        } catch { /* Unavailable or invalid browser state is ignored. */ }
      }
      if (!restored.length) return;
      const opened = restored.map((tab) => ({ ...tab, ...editorSessions() }));
      setTabs((before) => [...before, ...opened.filter((tab) => !tab.savedId || !before.some(({ savedId }) => savedId === tab.savedId))]);
      const selected = restored.find(({ id }) => id === activeId) ?? restored.at(-1)!;
      if (!activeRef.current[selected.projectId]) activate(selected, "restore");
    },
  });
  const recovery = useMemo(() => draftScope ? JSON.stringify(recoverySnapshot(currentTabs, current?.id)) : "", [draftScope, currentTabs, current?.id]);
  useEffect(() => {
    if (!restore.denied || !workspaceId) return;
    void clearWorkspaceState(`studio.workbench:${user.id}:${workspaceId}:`);
    revalidateMembership();
  }, [restore.denied, workspaceId, user.id]);
  const templates = JSON.stringify(safeDraftReferences(currentTabs));
  useEffect(() => {
    if (!draftScope || restore.denied || restore.loading || restore.retryable || !restoredDrafts.current.has(draftScope)) return;
    void saveRecovery(draftScope, JSON.parse(recovery)).catch(() => {
      try { sessionStorage.setItem(draftScope, templates); } catch { /* Keep the live editor available. */ }
    });
  }, [draftScope, recovery, templates, restore.loading, restore.retryable, restore.denied]);
  function createRequest(name = "Untitled request", folder: string | null = null, sample = false) {
    if (!project || !canEdit || operation.current) return;
    openRead.current?.abort(); setLoading(undefined);
    const draft = newRequestDraft();
    if (sample) Object.assign(draft, { method: "POST", url: registrationUrl, bodyText: exampleBody,
      headers: [{ id: 0, key: "Content-Type", value: "application/json" }] });
    startDraft(name, draft, folder ?? undefined, undefined, !sample && name === "Untitled request");
    setDrawerOpen(false);
    requestAnimationFrame(() => document.getElementById("dp-request-url")?.focus());
  }
  function startDraft(name: string, draft: RequestDraft, folderId?: string, imported?: RequestTab["imported"], pristine = false) {
    if (!project || !canEdit || operation.current) return undefined;
    openRead.current?.abort();
    setLoading(undefined);
    const id = crypto.randomUUID();
    put({ id, instance: id, projectId: project.id, folderId, name, draft, imported, revision: 0,
      baseline: pristine ? draftKey({ name, draft }) : undefined });
    return id;
  }
  function applyOperation(imported: NonNullable<RequestTab["imported"]>, server: string) {
    const method = HTTP_METHODS.find((item) => item === imported.method);
    if (!method || !project || !canEdit || operation.current || !go("request")) return false;
    const { url, headers, queries, bodyText, advanced } = importedRequestValues(imported, server);
    const id = startDraft(`${method} ${imported.path}`.slice(0, 100), {
      ...newRequestDraft(), method, url, bodyText, advanced,
      headers: headers.map((row, id) => ({ ...row, id })), queries: queries.map((row, id) => ({ ...row, id })),
    }, undefined, imported);
    if (!id) return false;
    setImportedTabs((before) => ({ ...before, [project.id]: id }));
    report("Endpoint opened in a new request tab.");
    requestAnimationFrame(() => document.getElementById("dp-request-url")?.focus());
    return true;
  }
  function reviewImport(view: "request" | "tests") {
    const tab = project && currentTabs.find(({ id }) => id === importedTabs[project.id]);
    if (!tab) { report("The imported draft was closed. Select Use endpoint to open a new draft.", true); return; }
    if (go(view)) activate(tab);
  }

  function setIssue(id: string, issue?: EditorIssue) { setIssues((before) => ({ ...before, [id]: issue })); }
  function update(draft: Partial<RequestDraft>) {
    if (!current || !canEdit || operation.current === "foreground") return;
    setIssue(current.id);
    const editedAt = Date.now();
    patch(current.id, (tab) => changeDraft(tab, draft, editedAt));
  }
  function invalid(tab: RequestTab, error: unknown) {
    const field = error instanceof RequestDraftError ? error.field : undefined;
    setIssue(tab.id, { field, message: message(error, "Check the request configuration.") });
    if (field === "url") requestAnimationFrame(() => document.getElementById("dp-request-url")?.focus());
    else if (field && field !== "timeout") {
      patch(tab.id, (next) => ({ ...next, requestSection: field }));
      setPanelLayout("split");
      if (section === "tests" || section === "assertions" || section === "regression") go("request");
    }
  }

  async function send() {
    if (!current || !executionAvailable || !canEdit || !environments.runnable || sends.current.has(current.id) || operation.current === "foreground") return;
    const tab = current;
    const activeEnvironment = environments.active;
    const scope = activeEnvironment && { projectId: tab.projectId, environmentId: activeEnvironment.id, revision: activeEnvironment.updatedAt };
    let config;
    try { config = buildRequestDraft(tab.draft); }
    catch (badDraft) { invalid(tab, badDraft); return; }
    setIssue(tab.id);
    const execution = beginExecution(workspaceId, agents.headers);
    sends.current.set(tab.id, execution); setBusy(new Set(sends.current.keys()));
    function result(result: RequestExecutionResult) {
      if (mounted.current && sends.current.get(tab.id) === execution) patch(tab.id, (next) => next.instance === tab.instance ? receiveReply(next, tab, result, environmentKey) : next);
    }
    try {
      const response = await executePlaygroundRequest(config, workspaceId, scope, {
        ...execution, headers: { ...execution.headers, ...historyHeaders(tab.projectId, tab.savedId), "x-studio-capture": "1" },
      });
      if (response.result.historyError) report(response.result.historyError, true);
      if ([401, 403].includes(response.status)) { onFailure(new WorkspaceRequestError("", response.status)); report("Execution access changed. Refresh your workspace and try again.", true); }
      else { result(response.result); if (response.status === 409) environments.retry(); }
    } catch {
      result(execution.signal.aborted ? { kind: "cancelled", message: "Execution cancelled.", durationMs: 0 }
        : { kind: "network-error", message: "Could not reach the execution service. Retry when the service is available.", durationMs: 0 });
    } finally { if (sends.current.get(tab.id) === execution) sends.current.delete(tab.id); setBusy(new Set(sends.current.keys())); }
  }

  async function persist(tab: RequestTab, destination: string | null | undefined, name: string, draft = serializeRequestDraft(tab.draft),
    options: { copy?: boolean; quiet?: boolean } = {}) {
    if (!workspaceId) throw new Error("Choose an accessible workspace before saving.");
    const cleanName = nameOf(name);
    const { copy, quiet } = options;
    const requestId = copy ? undefined : tab.savedId;
    const previous = tab.saved;
    if (requestId && !previous?.revision) throw new Error("Reopen this request to load its saved revision.");
    const temporaryId = !requestId || copy ? crypto.randomUUID() : undefined;
    if (temporaryId) catalog.rememberRequest(tab.projectId, destination ?? null,
      { id: temporaryId, name: cleanName, method: draft.method, incomplete: false, pending: true });
    if (!copy) setSavingRequest(tab.id);
    try {
      const written = requestId
        ? await saveLocatedRequest(workspaceId, tab.projectId, requestId, destination ?? null, cleanName, draft, previous!.revision)
        : { ...await writeWorkspaceRequest(workspaceId, { projectId: tab.projectId, collectionId: destination },
          cleanName, draft), collectionId: destination ?? null, relocated: false };
      if (copy) put(tabFromSaved(tab.projectId, { ...draft, ...written, name: cleanName, incomplete: false }));
      else patch(tab.id, (next) => saveSnapshot(next, tab, written, written.collectionId, cleanName, draft));
      if (!requestId || copy) catalog.rememberRequest(tab.projectId, destination ?? null,
        { id: written.id, name: cleanName, method: draft.method, incomplete: false, pending: true }, temporaryId);
      if (written.relocated) catalog.relocateRequest(tab.projectId, written.id, written.collectionId);
      if (written.relocated || previous?.name !== cleanName || previous?.content?.method !== draft.method || !requestId) {
        catalog.refresh();
      }
      if (!quiet) { reveal(tab.projectId, ...(written.collectionId ? [written.collectionId] : [])); report("Request saved."); }
    } catch (problem) {
      if (temporaryId) catalog.forgetRequest(tab.projectId, destination ?? null, temporaryId);
      throw problem;
    } finally {
      if (!copy) setSavingRequest(undefined);
    }
  }
  function saveFailed(tab: RequestTab, problem: unknown) {
    const conflict = problem instanceof WorkspaceRequestError && problem.code === "request-revision-conflict";
    patch(tab.id, (next) => next.instance === tab.instance ? { ...next,
      saveFailure: { snapshot: draftKey(tab), message: message(problem, "Could not save the request."),
        field: problem instanceof RequestDraftError ? problem.field : undefined,
        revisionConflict: conflict ? tab.saved?.revision : undefined } } : next);
  }
  function saveAutomatically(tab: RequestTab) {
    if (!canEdit || operation.current || dialog || choice || titleEdit?.id === tab.id) return;
    const destination = tab.folderId;
    let draft;
    try { draft = serializeRequestDraft(tab.draft); }
    catch (problem) { saveFailed(tab, problem); return; }
    void write(() => persist(tab, destination, tab.name, draft, { quiet: true }), true).catch((problem) => saveFailed(tab, problem));
  }

  function save(copy = false) {
    if (!current || !project || !canEdit || operation.current || titleEdit?.id === current.id) return;
    const tab = current;
    if (tab.savedId && !copy && !isDirty(tab)) return;
    setIssue(tab.id);
    let draft;
    try { draft = serializeRequestDraft(tab.draft); }
    catch (problem) {
      saveFailed(tab, problem);
      if (problem instanceof RequestDraftError) invalid(tab, problem);
      return;
    }
    const destination = tab.folderId ?? null;
    if (tab.savedId && !copy) {
      const folder = tab.folderId;
      void write(() => persist(tab, folder, tab.name, draft)).catch((problem) => saveFailed(tab, problem));
      return;
    }
    const collectionOptions = allCollections(project);
    setDialog({ project, folder: destination ?? undefined, config: {
      title: "Save request", action: "Save request", name: copy ? `${tab.name} copy` : tab.name, chooseCollection: true,
      warning: draft.config.needsSecrets ? "Credentials will be left out of the saved request." : undefined,
      run: (name, _, folder) => write(() => persist(tab, folder, name, draft, { copy })),
    }, collectionOptions });
  }
  const saveAllTabs = accessible.filter((tab) => tab.savedId && isDirty(tab) && titleEdit?.id !== tab.id);
  function saveAll() {
    if (!canEdit || operation.current || !saveAllTabs.length) return;
    void write(async () => {
      let saved = 0;
      const failed: string[] = [];
      for (const tab of saveAllTabs) {
        try {
          await persist(tab, tab.folderId, tab.name, serializeRequestDraft(tab.draft), { quiet: true });
          saved++;
        } catch (problem) {
          saveFailed(tab, problem);
          failed.push(tab.name);
          if (authorizationLost(problem)) { onFailure(problem); break; }
        }
      }
      report(failed.length ? `Saved ${saved} of ${saveAllTabs.length} requests. Could not save ${failed.join(", ")}. Unsaved drafts are still open.`
        : `Saved ${saved} ${saved === 1 ? "request" : "requests"}.`, Boolean(failed.length));
    }).catch((problem) => report(message(problem, "Could not save the requests."), true));
  }
  function forget(ids: string[]) {
    for (const id of ids) {
      sends.current.get(id)?.abort();
      sends.current.delete(id);
    }
    setBusy(new Set(sends.current.keys()));
    restore.closeDuringRestore(tabs.flatMap((tab) => ids.includes(tab.id) && tab.savedId ? [tab.savedId] : []));
    if (current && ids.includes(current.id)) {
      const next = currentTabs.filter(({ id }) => !ids.includes(id)).at(-1);
      if (next) activate(next);
      else {
        const nextActive = { ...activeRef.current, [current.projectId]: undefined };
        activeRef.current = nextActive;
        setActive(nextActive);
        setActiveVersion((version) => version + 1);
      }
    }
    setTabs((before) => before.filter(({ id }) => !ids.includes(id)));
    const closed = tabs.filter(({ id }) => ids.includes(id)).map(({ instance }) => instance);
    setVisitedTools((before) => new Set([...before].filter((instance) => !closed.includes(instance))));
    setIssues((before) => Object.fromEntries(Object.entries(before).filter(([id]) => !ids.includes(id))));
    if (titleEdit && ids.includes(titleEdit.id)) setTitleEdit(undefined);
    requestAnimationFrame(() => {
      const next = shell.current?.querySelector<HTMLElement>('.dp-open-tabs [aria-selected="true"], .dp-new-tab');
      if (next && !document.querySelector("dialog[open]")) next.focus({ preventScroll: true });
    });
  }
  function guard(ids: string[], finish: () => void, switching = false) {
    if (operation.current) { report("Wait for the workspace change to finish, then try again."); return; }
    const dirty = modified.filter(({ id }) => ids.includes(id)).map(({ id }) => id);
    if (!dirty.length && !(switching && namingDirty)) { finish(); return; }
    setChoice({ ids: dirty, finish, saveLabel: switching ? "Save and continue" : "Save and close", title: switching ? "Save changes before switching workspaces?" : "Save changes before closing?",
      description: dirty.length ? `${dirty.length} ${dirty.length === 1 ? "request has" : "requests have"} unsaved changes.${switching && namingDirty ? " This also closes the Explorer name field." : ""}`
        : "The Explorer has an unsubmitted name." });
  }
  function chooseWorkspaceSafely(id: string, projectId?: string) {
    if (id === workspaceId && projectId) { go("request", projectId); return; }
    if (environmentSaving) { report("Wait for the environment save to finish.", true); return; }
    if (id !== workspaceId && (!(environmentDirty || teamDirty || profileDirty) || window.confirm("Discard unsaved environment and settings changes?"))) guard(tabs.map(({ id }) => id), () => chooseWorkspace(id, projectId), true);
  }
  function reveal(...ids: string[]) {
    setCollapsed((before) => new Set([...before].filter((id) => !ids.includes(id))));
  }
  function revealFolder(owner: ProjectSummary, folderId?: string | null) {
    reveal(owner.id, ...explorerFolderPath(owner.collections, folderId).map(({ id }) => id));
  }
  function setPanelLayout(next: PanelLayout) {
    if (next === "request-max" || next === "response-max") setMaximized(next);
    else { setMaximized(undefined); setLayoutPref(next); }
  }
  function renameTitle(id: string) {
    const tab = currentTabs.find((item) => item.id === id);
    if (!canEdit || !tab || operation.current) return;
    if (titleEdit && titleEdit.id !== id && nameDirty) {
      report("Confirm or cancel the current request name before renaming another tab.", true);
      return;
    }
    activate(tab);
    setTitleEdit({ id, value: tab.name });
  }
  function cancelTitle(focus: boolean) {
    setTitleEdit(undefined);
    if (focus && current) requestAnimationFrame(() => {
      if (activeRef.current[current.projectId] === current.id) document.getElementById("dp-rename-current-request")?.focus();
    });
  }
  const titleName: NameEditor | null = current && titleEdit?.id === current.id ? {
    pending: writing || autoWriting,
    input: { value: titleEdit.value, change: (value) => setTitleEdit({ id: current.id, value }) },
    commit: (value, restoreFocus = true) => {
      if (!canEdit || operation.current) return;
      let name: string;
      try { name = nameOf(value); }
      catch (problem) { report(message(problem, "Could not rename the draft."), true); return; }
      const { id, projectId, savedId, folderId, saved } = current;
      if (!savedId || !saved) { patch(id, (tab) => ({ ...tab, name })); cancelTitle(restoreFocus); return; }
      if (name === saved.name) { cancelTitle(restoreFocus); return; }
      void write(async () => {
        const renamed = await renameWorkspaceRequest(workspaceId, { projectId, collectionId: folderId ?? null, requestId: savedId }, name, saved.revision, true);
        patch(id, (tab) => renamePersistedTab(tab, name, renamed));
        catalog.rememberRequest(projectId, folderId ?? null, { id: savedId, name, method: saved.content?.method ?? null, incomplete: !saved.content });
        catalog.refresh(); cancelTitle(restoreFocus);
      }).catch((problem) => report(message(problem, "Could not rename the request."), true));
    }, cancel: cancelTitle,
  } : null;

  function createProject() {
    showProjectDialog(null);
  }

  function showProjectDialog(item: ProjectSummary | null) {
    if (!canEdit || operation.current || !catalog.projects) return;
    setDialog({ config: { title: item ? "Edit project" : "Create project", action: item ? "Save project" : "Create project",
      name: item?.name ?? "", description: item?.description ?? "",
      destinations: item ? undefined : workspaces.filter((scope) => canEditWorkspace(scope.role)).sort((a, b) => Number(b.id === workspaceId) - Number(a.id === workspaceId)),
      run: (name, description, _folder, options) => write(async () => {
        if (!item && options?.destination && options.destination !== workspaceId) {
          if (modified.length || environmentDirty || teamDirty || profileDirty || namingDirty) throw new Error("Save your changes before creating a project in another workspace.");
          const created = await teamRequest<{ id: string }>("projects", "POST", { name, description }, undefined, options.destination);
          chooseWorkspace(options.destination, created.id);
          return;
        }
        const snapshot = catalog.projects ?? [];
        const temporary = crypto.randomUUID();
        catalog.replaceProjects(item ? snapshot.map((row) => row.id === item.id ? { ...row, name, description } : row)
          : [...snapshot, { id: temporary, name, description, requests: [], collections: [], pending: true }]);
        try {
          if (item) await scoped("projects", "PATCH", { projectId: item.id, name, description });
          else {
            const created = await scoped<{ id: string }>("projects", "POST", { name, description });
            catalog.replaceProjects([...snapshot, { id: created.id, name, description, requests: [], collections: [] }]);
          }
          catalog.refresh(); report(item ? "Project updated." : "Project created.");
        } catch (error) {
          catalog.replaceProjects(snapshot);
          throw error;
        }
      }),
    } });
  }
  function editFolder(owner: ProjectSummary, item?: { id: string; name: string }, newDraft?: RequestTab) {
    if (!canEdit || operation.current) return;
    setDialog({ config: { title: item ? "Rename folder" : "Create folder", action: item ? "Rename folder" : "Create folder", name: item?.name ?? "",
      warning: newDraft ? "Save your draft in this folder after it has been created." : undefined,
      run: (name) => write(async () => {
        const temporaryId = item ? undefined : crypto.randomUUID();
        if (temporaryId) catalog.rememberCollection(owner.id,
          { id: temporaryId, name, parentCollectionId: null, children: [], requests: [], pending: true });
        try {
          const saved = await scoped<{ id: string; parentCollectionId: string | null }>("collections", item ? "PATCH" : "POST",
            { projectId: owner.id, collectionId: item?.id, name });
          const previous = item && allCollections(owner).find(({ id }) => id === item.id);
          catalog.rememberCollection(owner.id, previous ? { ...previous, name }
            : { id: saved.id, name, parentCollectionId: saved.parentCollectionId, children: [], requests: [], pending: true }, temporaryId);
          const id = saved.id;
          if (newDraft) patch(newDraft.id, (tab) => ({ ...tab, folderId: id }));
          catalog.refresh(); reveal(owner.id, id); report(item ? "Folder renamed." : newDraft ? "Folder created. Select Save to store your draft." : "Folder created.");
        } catch (problem) {
          if (temporaryId) catalog.forgetCollection(owner.id, temporaryId);
          throw problem;
        }
      }),
    } });
  }
  function remove(resource: Resource, scope: { projectId: string; collectionId?: string; requestId?: string }, label: string) {
    if (!canEdit || operation.current) return;
    const kind = { projects: "project", collections: "folder", requests: "request" }[resource];
    const owner = catalog.projects?.find(({ id }) => id === scope.projectId);
    const descendantIds = scope.collectionId && owner
      ? [scope.collectionId, ...allCollections(owner).filter((folder) => {
        let parent = folder.parentCollectionId;
        while (parent) {
          if (parent === scope.collectionId) return true;
          parent = allCollections(owner).find(({ id }) => id === parent)?.parentCollectionId ?? null;
        }
        return false;
      }).map(({ id }) => id)] : [];
    const affected = accessible.filter((tab) => tab.projectId === scope.projectId &&
      (!scope.collectionId || descendantIds.includes(tab.folderId ?? "")) && (!scope.requestId || tab.savedId === scope.requestId));
    if (affected.some(({ id }) => sends.current.has(id))) { report("Wait for affected requests to finish before deleting this resource.", true); return; }
    setDialog({ config: { title: `Delete ${kind}?`, action: `Delete ${kind}`, danger: true,
      warning: `“${label}” will be permanently deleted.${kind === "project" ? " Its folders, requests and environments will also be deleted." :
        kind === "folder" ? " Its saved requests will also be deleted." : ""}${affected.some((tab) => modified.some(({ id }) => id === tab.id)) ? " Unsaved changes in affected tabs will be discarded." : ""}`,
      run: () => write(async () => {
        openRead.current?.abort(); setLoading(undefined);
        const snapshot = catalog.projects;
        if (kind === "project" && snapshot) catalog.replaceProjects(snapshot.filter(({ id }) => id !== scope.projectId));
        try { await scoped(resource, "DELETE", scope); }
        catch (error) { if (snapshot) catalog.replaceProjects(snapshot); throw error; }
        forget(affected.map(({ id }) => id));
        if (kind === "project" && scope.projectId === projectId) go("projects", "");
        catalog.refresh(); report(`${kind[0].toUpperCase()}${kind.slice(1)} deleted.`);
      }),
    } });
  }

  function startNaming(edit: ExplorerNaming) {
    if (!project || !canEdit || operation.current) return;
    if (naming && naming.value) { report("Confirm or cancel the current Explorer name first.", true); return; }
    const folders = flattenCollections(project.collections);
    const folderId = edit.kind === "rename-folder" ? edit.id : edit.kind === "new-folder" ? edit.parentCollectionId
      : edit.kind === "new-request" ? edit.folderId : requestFolder(project.collections, edit.id);
    const request = edit.kind === "rename-request" ? [...project.requests, ...flattenCollections(project.collections).flatMap(({ requests }) => requests)]
      .find(({ id }) => id === edit.id) : undefined;
    setSearch(""); revealFolder(project, folderId);
    setNaming({ ...edit, value: edit.kind === "rename-folder" ? folders.find(({ id }) => id === edit.id)?.name ?? "" : request?.name ?? "" });
  }
  function startProjectNaming(owner: ProjectSummary) {
    if (!canEdit || operation.current) return;
    if (naming && naming.value) { report("Confirm or cancel the current name first.", true); return; }
    setNaming({ kind: "project", id: owner.id, value: owner.name });
  }
  function closeNaming(focus: boolean) {
    const target = naming && ("id" in naming ? `dp-resource-${naming.id}` : naming.kind === "new-folder" ? "dp-new-explorer-folder" : "dp-new-explorer-request");
    setNaming(undefined);
    if (focus && target) requestAnimationFrame(() => document.getElementById(target)?.focus());
  }
  function commitName(value: string, restoreFocus = true) {
    if (!naming || !canEdit || operation.current) return;
    const edit = naming;
    const owner = edit.kind === "project" ? catalog.projects?.find(({ id }) => id === edit.id) : project;
    if (!owner) return;
    let name: string;
    try { name = nameOf(value); }
    catch (problem) { report(message(problem, "Enter a valid name."), true); return; }
    const existingName = edit.kind === "project" ? owner.name : edit.kind === "rename-folder"
      ? allCollections(owner).find(({ id }) => id === edit.id)?.name
      : edit.kind === "rename-request" ? [...owner.requests, ...allCollections(owner).flatMap(({ requests }) => requests)].find(({ id }) => id === edit.id)?.name : undefined;
    if (existingName === name) { closeNaming(restoreFocus); return; }
    if (edit.kind === "new-request") {
      const temporaryId = crypto.randomUUID();
      const collectionId = edit.folderId ?? null;
      catalog.rememberRequest(owner.id, collectionId, { id: temporaryId, name, method: null, incomplete: true, pending: true });
      closeNaming(false);
      void write(async () => {
        const created = await writeWorkspaceRequest(workspaceId, { projectId: owner.id, collectionId: edit.folderId }, name);
        const request: SavedRequest = { id: created.id, collectionId: edit.folderId ?? null, name, revision: created.revision,
          method: null, url: null, timeoutMs: null, config: null, incomplete: true };
        catalog.rememberRequest(owner.id, request.collectionId, { id: request.id, name: request.name, method: null, incomplete: true }, temporaryId);
        put(tabFromSaved(owner.id, request));
        catalog.refresh(); reveal(owner.id, ...(edit.folderId ? [edit.folderId] : []));
        closeNaming(false);
        setDrawerOpen(false);
        report("Request created.");
      }).catch((problem) => {
        catalog.forgetRequest(owner.id, collectionId, temporaryId);
        setNaming({ ...edit, value: name });
        report(message(problem, "Could not create the request."), true);
      });
      return;
    }
    if (edit.kind === "new-folder") {
      const temporaryId = crypto.randomUUID();
      const parentCollectionId = edit.parentCollectionId ?? null;
      catalog.rememberCollection(owner.id, { id: temporaryId, name, parentCollectionId, children: [], requests: [], pending: true });
      reveal(owner.id, ...(parentCollectionId ? [parentCollectionId] : []), temporaryId);
      closeNaming(false);
      void write(async () => {
        const saved = await scoped<{ id: string; parentCollectionId: string | null }>("collections", "POST",
          { projectId: owner.id, parentCollectionId: edit.parentCollectionId, name });
        catalog.rememberCollection(owner.id, { id: saved.id, name, parentCollectionId: saved.parentCollectionId, children: [], requests: [] }, temporaryId);
        reveal(owner.id, ...(saved.parentCollectionId ? [saved.parentCollectionId] : []), saved.id);
        setCreatedFolder({ projectId: owner.id, id: saved.id });
        setActiveVersion((version) => version + 1);
        catalog.refresh(); report("Folder created.");
      }).catch((problem) => {
        catalog.forgetCollection(owner.id, temporaryId);
        setNaming({ ...edit, value: name });
        report(message(problem, "Could not create the folder."), true);
      });
      return;
    }
    void write(async () => {
      if (edit.kind === "project") {
        if (catalog.projects) catalog.replaceProjects(catalog.projects.map((row) => row.id === owner.id ? { ...row, name } : row));
        await scoped("projects", "PATCH", { projectId: owner.id, name, description: owner.description });
      } else if (edit.kind === "rename-folder") {
        const previous = allCollections(owner).find(({ id }) => id === edit.id);
        if (previous) catalog.rememberCollection(owner.id, { ...previous, name });
        const saved = await scoped<{ id: string; parentCollectionId: string | null }>("collections", "PATCH",
          { projectId: owner.id, collectionId: edit.id, name });
        const id = saved.id;
        reveal(owner.id, id);
      } else {
        const folder = requestFolder(owner.collections, edit.id);
        const summary = (folder ? allCollections(owner).find(({ id }) => id === folder)?.requests : owner.requests)?.find(({ id }) => id === edit.id);
        if (!summary) throw new Error("That request is no longer available.");
        catalog.rememberRequest(owner.id, folder, { ...summary, name });
        const renamed = await renameWorkspaceRequest(workspaceId, { projectId: owner.id, collectionId: folder, requestId: edit.id }, name,
          tabs.find(({ savedId }) => savedId === edit.id)?.saved?.revision, true);
        setTabs((before) => before.map((tab) => tab.savedId === edit.id ? renamePersistedTab(tab, name, renamed) : tab));
      }
      catalog.refresh(); closeNaming(restoreFocus); report("Name updated.");
    }).catch((problem) => {
      if (catalog.projects) catalog.replaceProjects(catalog.projects);
      catalog.refresh();
      report(message(problem, "Could not update the name."), true);
    });
  }

  function descendantRequestIds(owner: ProjectSummary, resources: ExplorerResourceRef[]) {
    const selectedFolders = new Set(resources.filter(({ kind }) => kind === "folder").map(({ id }) => id));
    const requests = [...owner.requests, ...allCollections(owner).flatMap(({ requests }) => requests)];
    return requests.filter((request) => {
      if (resources.some((item) => item.kind === "request" && item.id === request.id)) return true;
      let folderId = requestFolder(owner.collections, request.id);
      while (folderId) {
        if (selectedFolders.has(folderId)) return true;
        folderId = allCollections(owner).find(({ id }) => id === folderId)?.parentCollectionId ?? null;
      }
      return false;
    }).map(({ id }) => id);
  }

  async function performExplorerOperation(kind: "move" | "copy" | "duplicate" | "delete", resources: ExplorerResourceRef[], destinationId: string | null, clearCutClipboard = false) {
    if (!project || !workspaceId || !resources.length) return;
    if (operation.current || !canEdit) { report("Wait for the current workspace change to finish.", true); return; }
    const ownerId = project.id;
    if (kind === "move") setProjectPreview(moveCatalogResources(project, resources, destinationId));
    if (kind === "duplicate" || kind === "copy") setProjectPreview(previewCopies(project, resources, kind, destinationId));
    if (kind === "delete") {
      for (const resource of resources) {
        if (resource.kind === "folder") catalog.forgetCollection(ownerId, resource.id);
        else catalog.forgetRequest(ownerId, requestFolder(project.collections, resource.id), resource.id);
      }
    }
    return write(async () => {
      const result = await operateWorkspaceResources(workspaceId, ownerId, kind, resources, destinationId);
      catalog.replaceProjects(result.projects);
      if (kind === "delete") {
        const removed = new Set(result.removedRequests);
        forget(tabs.filter(({ savedId }) => savedId && removed.has(savedId)).map(({ id }) => id));
        report(resources.length === 1 ? "Resource deleted." : `${resources.length} resources deleted.`);
      } else if (kind === "move") {
        if (clearCutClipboard) setResourceClipboard(undefined);
        const refreshed = result.projects.find(({ id }) => id === ownerId);
        if (refreshed) revealFolder(refreshed, destinationId);
        report(resources.length === 1 ? "Resource moved." : `${resources.length} resources moved.`);
      } else {
        reveal(ownerId, ...(destinationId ? [destinationId] : []), ...result.resources.filter(({ kind: itemKind }) => itemKind === "folder").map(({ id }) => id));
        report(resources.length === 1 ? "Resource duplicated." : `${resources.length} resources copied.`);
      }
    }).catch((problem) => {
      if (kind === "delete" && catalog.projects) catalog.replaceProjects(catalog.projects);
      report(message(problem, "Could not complete the Explorer operation. Refresh to check the result."), true); throw problem;
    }).finally(() => setProjectPreview(undefined));
  }

  function setResourceClipboardAction(action: "cut" | "copy" | "paste", resources: ExplorerResourceRef[], destinationId: string | null) {
    if (!workspaceId || !project) return;
    if (!canEdit) { report("An editor role is required to change Explorer resources.", true); return; }
    if (action === "cut" || action === "copy") {
      if (!resources.length) return;
      setResourceClipboard({ workspaceId, projectId: project.id, mode: action === "cut" ? "move" : "copy", resources: resources.map(({ kind, id }) => ({ kind, id })) });
      report(action === "cut" ? "Ready to move. Choose a destination and paste." : "Resources copied.");
      return;
    }
    const clipboard = resourceClipboard;
    if (!clipboard || clipboard.workspaceId !== workspaceId || clipboard.projectId !== project.id) {
      report("The Explorer clipboard is empty for this project.", true); return;
    }
    void performExplorerOperation(clipboard.mode, clipboard.resources, destinationId, clipboard.mode === "move").catch(() => {});
  }

  function moveResourcesToDestination(resources: ExplorerResourceRef[]) {
    if (!project || !resources.length) return;
    setDialog({ project, collectionOptions: collectionPathOptions(project.collections), folder: undefined, config: {
      title: "Move resources", action: "Move", chooseCollection: true,
      run: async (_name, _description, collectionId) => { await performExplorerOperation("move", resources, collectionId); },
    } });
  }

  function explorerResourceActions(resources: ExplorerResourceRef[], destinationId: string | null) {
    if (!project || !resources.length) return [];
    const canManage = canEdit && !resources.some(({ id }) => allCollections(project).some(({ id: folderId, pending }) => folderId === id && pending));
    const clipboardMatches = resourceClipboard?.workspaceId === workspaceId && resourceClipboard?.projectId === project.id;
    const actions: MenuAction[] = [];
    if (canManage) actions.push(
      { label: "Cut", shortcut: "Ctrl+X", run: () => setResourceClipboardAction("cut", resources, destinationId) },
      { label: "Copy", shortcut: "Ctrl+C", run: () => setResourceClipboardAction("copy", resources, destinationId) },
      ...(clipboardMatches ? [{ label: "Paste", shortcut: "Ctrl+V", run: () => setResourceClipboardAction("paste", [], destinationId) }] : []),
      { label: "Duplicate", separator: true, run: () => { void performExplorerOperation("duplicate", resources, null).catch(() => {}); } },
      { label: "Move to…", run: () => moveResourcesToDestination(resources) },
      { label: "Move to project root", disabled: resources.every(({ kind, id }) => kind === "folder"
        ? project.collections.some((folder) => folder.id === id) : project.requests.some((request) => request.id === id)),
        reason: "These resources are already at the project root.", run: () => { void performExplorerOperation("move", resources, null).catch(() => {}); } },
      { label: resources.length === 1 ? "Delete" : `Delete ${resources.length} resources`, shortcut: "Delete", danger: true, run: () => {
        const tabIds = accessible.filter(({ savedId }) => savedId && descendantRequestIds(project, resources).includes(savedId)).map(({ id }) => id);
        guard(tabIds, () => { void performExplorerOperation("delete", resources, null).catch(() => {}); });
      } },
    );
    if (resources.length === 1 && resources[0].kind === "request") {
      const requestId = resources[0].id;
      const saved = [...project.requests, ...allCollections(project).flatMap(({ requests }) => requests)].find(({ id }) => id === requestId);
      if (canManage && saved?.method) actions.push({ label: "Schedule saved request", run: () => openSchedule({ kind: "requests", id: requestId, name: saved.name }) });
      if (canManage && saved?.method) actions.push({ label: "Monitor this API", run: () => openMonitor(saved) });
      actions.push(
        { label: "Copy Request URL", run: () => {
          if (!workspaceId) return;
          void loadWorkspaceRequest(workspaceId, { projectId: project.id, collectionId: requestFolder(project.collections, requestId), requestId })
            .then(async (request) => { if (!request.url) throw new Error("This incomplete request has no URL to copy."); await navigator.clipboard.writeText(request.url); report("Request URL copied."); })
            .catch((problem) => report(message(problem, "Could not copy the request URL."), true));
        } },
      );
      if (canManage) actions.push({ label: "Add to Workflow", run: () => {
          if (!workspaceId) return;
          void loadWorkspaceRequest(workspaceId, { projectId: project.id, collectionId: requestFolder(project.collections, requestId), requestId })
            .then((saved) => { const tab = tabFromSaved(project.id, saved); const request = buildRequestDraft(tab.draft); if (mounted.current && go("chains", project.id)) appendStep(project.id, [request, saved.name]); })
            .catch((problem) => report(message(problem, "Could not add the request to a workflow."), true));
        } });
    }
    return actions;
  }
  async function saveClosing(items: { id: string; name: string; folder: string | null }[]) {
    if (!choice) return;
    await write(async () => {
      // Validate the batch locally before writing so an invalid later draft cannot trigger partial saves.
      const snapshots = items.map(({ id, name, folder }) => {
        const tab = accessible.find((item) => item.id === id);
        const owner = tab && catalog.projects?.find(({ id }) => id === tab.projectId);
        if (!tab || !owner || (folder !== null && !allCollections(owner).some(({ id }) => id === folder))) {
          throw new Error("Choose an available folder for each request.");
        }
        return { tab, name: nameOf(name), folder, draft: serializeRequestDraft(tab.draft) };
      });
      for (const { tab, name, folder, draft } of snapshots) {
        try { await persist(tab, folder, name, draft, { quiet: true }); }
        catch (problem) {
          onFailure(problem);
          saveFailed(tab, problem);
          throw new Error(`Could not save “${name}”. ${message(problem, "Try again.")}`, { cause: problem });
        }
      }
      setChoice(undefined); choice.finish();
    });
  }
  function createWorkspace() {
    if (environmentSaving) { report("Wait for the environment save to finish.", true); return; }
    if ((environmentDirty || teamDirty || profileDirty) && !window.confirm("Discard unsaved environment and settings changes?")) return;
    guard(tabs.map(({ id }) => id), () => setDialog({ config: {
      title: "Create workspace", action: "Create workspace", name: "", description: "", createWorkspace: true,
      run: async (name, description, _folder, options) => {
        const next = await teamRequest<WorkspaceSummary>("teams", "POST", { name, description, type: options?.type });
        let notice = "Workspace created.";
        if (options?.email) {
          const result = await teamRequest<{ acceptedByProvider: boolean }>("invitations", "POST",
            { workspaceId: next.id, email: options.email, role: "VIEWER" }).catch(() => null);
          notice = result?.acceptedByProvider ? "Workspace created. Invitation accepted for sending." : "Workspace created. The invitation could not be sent. Review Invitations.";
        }
        createdWorkspace(next, notice);
      },
    } }), true);
  }
  function showExplorer() {
    setExplorerMode("auto"); setDrawerOpen(true);
    requestAnimationFrame(() => shell.current?.querySelector<HTMLInputElement>('input[aria-label="Find requests"]')?.focus());
  }

  const savedUrls = useMemo(() => JSON.stringify(currentTabs.flatMap(({ savedId, draft }) => savedId ? [[savedId, draft.url]] : [])), [currentTabs]);
  const tree = useMemo(() => {
    if (!project) return undefined;
    const source = projectPreview?.id === project.id ? projectPreview : project;
    const urls = new Map<string, string>(JSON.parse(savedUrls));
    const request = (row: ProjectSummary["requests"][number]) => ({ id: row.id, draft: { ...row, url: urls.get(row.id) } });
    function mapFolder(folder: CollectionSummary): ExplorerFolderModel {
      return { ...folder, requests: folder.requests.map(request), children: folder.children.map(mapFolder) };
    }
    return { id: source.id, name: source.name, requests: source.requests.map(request), folders: source.collections.map(mapFolder) };
  }, [project, projectPreview, savedUrls]);
  const projectNaming = naming?.kind === "project" ? {
    input: { value: naming.value, change: (value: string) => setNaming({ ...naming, value }) }, commit: commitName, cancel: closeNaming, pending: writing || autoWriting,
  } : null;
  function mayLeaveWorkbench() {
    if (environmentSaving) { report("Wait for the environment save to finish.", true); return false; }
    if (operation.current) { report("Wait for the workspace change to finish, then try again."); return false; }
    return !(modified.length || namingDirty || environmentDirty || teamDirty || profileDirty) ||
      window.confirm("Leave this workbench and discard your unsaved changes?");
  }
  const tool = isRequestTool(section) ? section : undefined;
  const editor = tool !== undefined;
  function projectPrompt(description: string) {
    if (catalog.error) return <Notice tone="error" action={<Button onClick={catalog.refresh}>Retry projects</Button>}>{catalog.error}</Notice>;
    if (catalog.pending) return <div className="dp-blank"><LoadingState>Loading projects…</LoadingState></div>;
    if (scopeBlocked) return <Blank title="Workspace unavailable" action={<Button onClick={refreshWorkspaces}>Retry workspaces</Button>}>
      Check your access or select another workspace.</Blank>;
    const empty = !catalog.projects?.length;
    return <Blank title={projectId ? "Project unavailable" : empty ? "No projects yet" : "Choose a project"}
      action={<Button onClick={() => go("projects", "")}>Browse projects</Button>}>
      {empty ? canEdit ? "Create a project to organize your requests." : "Ask a workspace editor to create a project." : description}
    </Blank>;
  }
  const autoSaveTabs = accessible.filter((tab) => titleEdit?.id !== tab.id);
  useAutoSave({ tabs: autoSaveTabs, editor: editor ? current : undefined, preference: autoSave,
    blocked: !canEdit || writing || autoWriting || Boolean(dialog || choice || naming || (editor && current && titleEdit?.id === current.id)), save: saveAutomatically });
  const writeInProgress = writing || autoWriting;
  useUnsavedPage(Boolean(modified.length || savingRequest || namingDirty || writeInProgress || environmentSaving || environmentDirty || teamDirty || profileDirty));
  const saveAllReason = writeInProgress ? "Wait for the current save to finish." : !saveAllTabs.length
    ? "There are no modified saved requests. Use Save to name and place a new request." : undefined;
  const viewLabel = section === "account" ? "Account settings" : section === "assertions" ? "Assertions" : section === "regression" ? "Regression" : section === "request" ? "API Client" :
    section === "settings" ? "Workspace settings" : nav.find(({ id }) => id === section)?.label;
  const footerScope = [workspace?.name, editor ? environments.summary?.name : undefined].filter(Boolean).join(" · ");
  const explorerLabel = drawerOpen ? "open" : explorerMode;
  const layout = maximized ?? layoutPref;
  const openProject = (id: string) => go("request", id);
  const workspaceChoices = workspaces.map(({ id, name, type }) => ({ value: id, label: type === "TEAM" ? name : `${name} (private)` }));
  function collapseExplorerFolders() {
    if (!project) return;
    setSearch("");
    setCollapsed((before) => new Set([...before, ...allCollections(project).map(({ id }) => id)]));
  }

  const assistantHere = project && assistant?.projectId === project.id ? assistant : undefined;
  function openAssistant(entry: AssistantEntry) {
    const id = entry.projectId ?? project?.id;
    if (!id || !canEdit || !catalog.projects?.some((item) => item.id === id)) return;
    if (id !== project?.id && !go(section, id)) return;
    setAssistant({ projectId: id, open: true, entry: { ...entry, at: performance.now() } });
  }
  function closeAssistant() {
    setAssistant((before) => before && ({ ...before, open: false }));
    document.getElementById("dp-assistant-trigger")?.focus({ preventScroll: true });
  }
  function currentAssistantAttachments(): AssistantAttachment[] {
    if (!current) return [];
    let value: object;
    try { value = buildRequestDraft(current.draft); }
    catch { value = { method: current.draft.method, url: current.draft.url }; }
    const name = current.name;
    const result = current.reply?.result;
    const evidenceName = replyIsStale(current, environmentKey) ? "Earlier execution of " + name : name;
    return [{ kind: "draft", name, value }, ...(result ? [{ kind: result.kind === "response" ? "response" as const : "failure" as const, name: evidenceName, value: result }] : [])];
  }
  async function openAssistantReference(target: { kind: ReferenceKind; id: string; name: string }) {
    if (!project || !workspaceId) return;
    if (target.kind === "request") { if (go("request")) await open(target.id, project); return; }
    if (target.kind === "execution") {
      if (go("history")) {
        setHistoryFilters({ ...emptyHistoryFilters, project: project.id });
        setAssistantRun(target.id); setHistorySeed((value) => value + 1);
      }
      return;
    }
    const key = `${project.id}/${target.kind}/${target.id}`;
    setAssistantReference({ name: target.name, key });
    try {
      const query = new URLSearchParams({ project: project.id, reference: target.kind, id: target.id });
      const { reference } = await teamRequest<{ reference: { evidence: unknown } }>(`assistant?${query}`, "GET", undefined, undefined, workspaceId);
      setAssistantReference((before) => before?.key === key ? { ...before, evidence: reference.evidence } : before);
    } catch (error) {
      setAssistantReference((before) => before?.key === key ? { ...before, error: message(error, "The saved definition is unavailable.") } : before);
    }
  }

  function openSchedule(target: ScheduleTarget) {
    if (!project || !canEdit) return;
    if (go("schedules")) setScheduleTarget({ projectId: project.id, target });
  }

  function openMonitor(request: { id: string; name: string }) {
    if (project && canEdit && go("monitoring")) setMonitorTarget({ projectId: project.id, request });
  }

  function openRetainedExecution(id: string, projectId = project?.id) {
    if (projectId && go("history", projectId)) {
      setHistoryFilters({ ...emptyHistoryFilters, project: projectId });
      setAssistantRun(id); setHistorySeed((value) => value + 1);
    }
  }

  function openNotification(event: AlertEvent) {
    if (event.projectId && !catalog.projects?.some(({ id }) => id === event.projectId)) {
      report("The project is unavailable. Refresh the project list or check access.", true); return;
    }
    if (event.historyId) openRetainedExecution(event.historyId, event.projectId ?? undefined);
    else if (event.kind === "breaking" && event.projectId && event.resourceId && go("contracts", event.projectId)) setContractEntry({ id: event.resourceId });
    else if (event.projectId && event.resourceId && ["blocked", "scheduled", "downtime", "degraded", "latency", "certificate", "recovery"].includes(event.kind)) {
      const view = ["blocked", "scheduled"].includes(event.kind) ? "schedules" : "monitoring";
      if (go(view, event.projectId)) setLinkedSchedule(event.resourceId);
    } else if (event.kind === "quota" || event.kind === "invitation" || event.kind === "membership") go("settings");
    else report("This execution is no longer available. Open History to review retained results.", true);
  }

  function configureAlert(target: AlertTarget) {
    if (go("settings")) setAlertTarget(target);
  }

  return <AgentContext.Provider value={agents}><ContractsContext.Provider value={project ? (entry) => { if (go("contracts", entry.projectId ?? project.id)) setContractEntry(entry); } : undefined}>
    <SuccessFeedback.Provider value={notify}><MonitorEntryContext.Provider value={canEdit && project ? openMonitor : undefined}><ScheduleEntryContext.Provider value={canEdit && project ? openSchedule : undefined}><AssistantEntryContext.Provider value={canEdit && !scopeBlocked ? openAssistant : undefined}><div className="dp-shell dp-integrated" data-studio-account={user.id} ref={shell} onWheelCapture={(event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.type === "number" && target === document.activeElement && !event.ctrlKey) target.blur();
  }} onKeyDown={(event) => {
    if (event.key === "Escape" && drawerOpen && !event.defaultPrevented && !dialog && !choice && !help) {
      setDrawerOpen(false); document.getElementById("dp-show-explorer")?.focus();
    }
  }}>
    <WorkbenchShortcuts enabled={!dialog && !choice && !help} editor={editor} find={showExplorer} save={save} saveAll={saveAll} send={send} />
    <header className="dp-header">
      <div className="dp-brand"><span className="dp-brand-mark"><Waypoints size={19} strokeWidth={2.1} /></span><strong>API Testing <span>Studio</span></strong></div>
      <nav className="dp-scope" aria-label="Workspace path" data-request-path={Boolean(editor && project)}>
        <ChevronRight size={13} aria-hidden="true" />
        <Dropdown label="Workspace" value={workspaceId ?? ""} options={[...workspaceChoices, { value: "create", label: "Create workspace" }]}
          disabled={writing} className="dp-scope-choice" onChange={(id) => id === "create" ? createWorkspace() : chooseWorkspaceSafely(id)} />
        <ChevronRight size={13} aria-hidden="true" />
        <Dropdown label="Project" value={project?.id ?? ""} disabled={writing || scopeBlocked || !catalog.projects} options={[{ value: "", label: "Choose project" },
          ...(catalog.projects?.map(({ id, name }) => ({ value: id, label: name })) ?? [])]}
          className="dp-scope-choice dp-project-choice" onChange={(id) => id ? go(section === "projects" ? "request" : section, id) : go(section === "projects" ? "projects" : section, "")} />
        {editor && project && <>
          {folderPath.slice(0, -1).map(({ id, name }) => <span className="dp-folder-ancestor" key={id}>
            <ChevronRight size={13} aria-hidden="true" /><span title={name}>{name}</span>
          </span>)}
          <ChevronRight size={13} aria-hidden="true" />
          <Dropdown label="Folder" value={breadcrumbFolder?.id ?? ""} className="dp-scope-choice dp-folder-choice"
            options={[{ value: "", label: "Project root" }, ...collectionPathOptions(project.collections)
              .map(({ id, name }) => ({ value: id, label: id === breadcrumbFolder?.id ? breadcrumbFolder.name : name }))]}
            onChange={(id) => {
              if (id === (breadcrumbFolder?.id ?? "")) return;
              setBrowseFolders((before) => ({ ...before, [project.id]: id }));
              revealFolder(project, id);
              const first = (id ? allCollections(project).find((folder) => folder.id === id)?.requests : project.requests)?.[0];
              if (first) void open(first.id, project);
              else {
                openRead.current?.abort();
                setLoading(undefined);
                const nextActive = { ...activeRef.current, [project.id]: undefined };
                activeRef.current = nextActive;
                setActive(nextActive);
                setActiveVersion((version) => version + 1);
                showExplorer();
              }
            }} />
          <ChevronRight size={13} aria-hidden="true" />
          <Dropdown label="Request" value={current?.id ?? ""} className="dp-scope-choice dp-request-choice"
            options={[{ value: "", label: "Choose request" }, ...(current ? [{ value: current.id, label: current.name }] : []),
              ...breadcrumbRequests.map(({ id, name }) => ({ value: id, label: name }))]}
            onChange={(id) => { if (id) void open(id, project); }} />
        </>}
      </nav>
      <div className="dp-header-actions">
        {workspaceId && !scopeBlocked && <NotificationBell key={workspaceId} workspaceName={workspace?.name} workspaceId={workspaceId} open={openNotification} history={() => go("notifications")} />}
        <Button id="dp-assistant-trigger" variant="quiet" className="dp-assistant-trigger" disabled={!project || !canEdit}
          aria-label="AI Testing Assistant" title={canEdit ? "AI Testing Assistant" : "An editor role is required"}
          aria-expanded={Boolean(assistantHere?.open)} onClick={() => assistantHere?.open ? closeAssistant() : openAssistant({})}><Sparkles size={16} /></Button>
        <ActionButton variant="quiet" className="dp-header-create" aria-label="Create project" title="Create project"
          reason={!canEdit ? "An editor role is required." : writeInProgress ? "Wait for the workspace change to finish."
            : !catalog.projects ? "Wait for projects to load." : undefined} onClick={createProject}><Plus size={16} /></ActionButton>
        <Dropdown label="Theme" value={theme} options={themeOptions} onChange={chooseTheme} className="dp-theme" />
        <AccountMenu user={user} openSettings={() => go("account")} beforeLeave={mayLeaveWorkbench} workbench={{
          openWorkspaceSettings: () => go("settings"), createWorkspace, reportError: (error) => report(error, true),
        }} />
      </div>
    </header>
    <div className="dp-workbench" style={{ "--dp-explorer-width": `${explorerWidth}px` } as CSSProperties} data-explorer={editor ? explorerLabel : "closed"}>
      <nav className="dp-rail" aria-label="Studio navigation">
        {nav.map(({ id, label, icon: Icon, ...entry }) => {
          const selected = section === id || id === "settings" && section === "account" || id === "tests" && (section === "regression" || section === "assertions" || section === "contracts");
          return <Button key={id} variant="quiet" className="dp-rail-item" title={label} aria-label={label} aria-current={selected ? "page" : undefined}
            onClick={() => go(id)}><Icon size={18} strokeWidth={1.75} aria-hidden="true" /><span>{"short" in entry ? entry.short : label}</span></Button>;
        })}
        <Button variant="quiet" className="dp-rail-item dp-help" title="Help" aria-label="Help" onClick={() => setHelp(true)}><CircleHelp size={17} aria-hidden="true" /></Button>
      </nav>
      {editor && <>
        <div className="dp-explorer-wrap">
          <Explorer key={project?.id} canEdit={canEdit && !writeInProgress} project={tree} active={current?.savedId} selectionVersion={activeVersion} createdFolder={createdFolder?.projectId === project?.id ? createdFolder?.id : undefined} search={search} setSearch={setSearch}
            collapsed={collapsed} toggle={(id) => {
              setCollapsed((before) => before.has(id) ? new Set([...before].filter((key) => key !== id)) : new Set([...before, id]));
            }} clickRequest={(id) => { void open(id, project, "explorer"); }}
            startNaming={startNaming} naming={naming && naming.kind !== "project" ? naming : null}
            nameInput={{ value: naming?.value ?? "", change: (value) => { if (naming && !operation.current) setNaming({ ...naming, value }); } }}
            commit={commitName} cancel={closeNaming}
            projectName={projectNaming} renameProject={() => { if (project) startProjectNaming(project); }}
            resourceActions={explorerResourceActions}
            onResourceOperation={(kind, resources, destinationId) => { void performExplorerOperation(kind, resources, destinationId).catch(() => {}); }}
            onClipboardAction={setResourceClipboardAction}
            rootActions={[
              ...(canEdit && project ? [
                { label: "New request", run: () => startNaming({ kind: "new-request" }) },
                { label: "New folder", run: () => startNaming({ kind: "new-folder" }) },
                ...(resourceClipboard?.workspaceId === workspaceId && resourceClipboard?.projectId === project.id
                  ? [{ label: "Paste into project root", shortcut: "Ctrl+V", separator: true, run: () => setResourceClipboardAction("paste", [], null) }] : []),
              ] : []),
            ]}
            explorerActions={[
              ...(project?.collections.length ? [
                { label: "Expand all folders", run: () => { setSearch(""); reveal(project.id, ...allCollections(project).map(({ id }) => id)); } },
                { label: "Collapse all folders", run: collapseExplorerFolders },
              ] : []),
              { label: "Refresh Explorer", run: () => { catalog.refresh(); refreshWorkspaces(); } },
              { label: "Hide Explorer", run: () => { setDrawerOpen(false); setExplorerMode("closed"); report("Explorer hidden.", false, showExplorer); requestAnimationFrame(() => document.getElementById("dp-show-explorer")?.focus()); } },
            ]}
            projectActions={[
              ...(canEdit && project ? [
                { label: "New request", run: () => startNaming({ kind: "new-request" }) },
                { label: "New folder", run: () => startNaming({ kind: "new-folder" }) },
                ...(resourceClipboard?.workspaceId === workspaceId && resourceClipboard?.projectId === project.id
                  ? [{ label: "Paste into project root", shortcut: "Ctrl+V", run: () => setResourceClipboardAction("paste", [], null) }] : []),
                { label: "Rename project", shortcut: "F2", run: () => startProjectNaming(project) },
                { label: "Edit project", run: () => showProjectDialog(project) },
                { label: "Delete project", danger: true, run: () => remove("projects", { projectId: project.id }, project.name) },
              ] : []), { label: "All projects", separator: true, run: () => go("projects") },
            ]}
            folderActions={(folder) => canEdit && project ? [
              { label: "New request", run: () => startNaming({ kind: "new-request", folderId: folder.id }) },
              { label: "New folder", run: () => startNaming({ kind: "new-folder", parentCollectionId: folder.id }) },
              { label: "Rename folder", shortcut: "F2", run: () => startNaming({ kind: "rename-folder", id: folder.id }) },
            ] : []}
            requestActions={(item) => [
              { label: "Open", run: () => { void open(item.id); } },
              ...(canEdit && project ? [
                { label: "Rename", shortcut: "F2", separator: true, run: () => startNaming({ kind: "rename-request", id: item.id }) },
              ] : []),
            ]} />
          <Divider axis="x" label="Resize explorer" value={explorerWidth} min={238} max={350} onChange={setExplorerWidth} reset={() => setExplorerWidth(256)} />
        </div>
        <button type="button" className="dp-drawer-backdrop" aria-label="Dismiss explorer" onClick={() => setDrawerOpen(false)} />
      </>}
      <main className="dp-main">
        {workspaceError && <Notice tone="error" action={<Button onClick={refreshWorkspaces}>Retry workspaces</Button>}>{workspaceError}</Notice>}
        {editor && catalog.error && <Notice tone="error" action={<Button onClick={() => { catalog.refresh(); refreshWorkspaces(); }}>Retry projects</Button>}>{catalog.error}</Notice>}
        {editor && restore.retryable > 0 && <Notice tone="error" action={<Button onClick={restore.retry}>Retry tabs</Button>}>
          Some saved tabs could not be opened. Their references have been kept.
        </Notice>}
        {editor && restore.denied && <Notice tone="error" action={<Button onClick={refreshWorkspaces}>Check access</Button>}>
          Access changed. Reopen the project after checking your permissions.
        </Notice>}
        <ToastStack {...toasts} />
        {section === "projects" && <WorkbenchProjects catalog={catalog} workspace={workspace} canEdit={canEdit} create={createProject} open={openProject}
          accountId={user.id} workspaces={workspaces} switchTo={chooseWorkspaceSafely} manage={(invite) => { if (go("settings")) setShowInvitations(invite); }}
          createWorkspace={createWorkspace} edit={showProjectDialog} rename={startProjectNaming} createFolder={editFolder}
          remove={(item) => remove("projects", { projectId: item.id }, item.name)} renaming={naming?.kind === "project" ? { id: naming.id, editor: projectNaming! } : undefined} />}
        {section === "contracts" && <div className="dp-page-host">
          {project && workspaceId ? <ContractsView key={project.id} projectId={project.id} workspaceId={workspaceId}
            canEdit={canEdit} owner={workspace?.role === "OWNER"} initial={contractEntry?.id} initialVersion={contractEntry?.version} draft={contractEntry?.draft}
            requestId={contractEntry?.request} notify={notify} showTests={() => go("tests")}
            open={(kind, id) => {
              if (kind === "Execution") openRetainedExecution(id);
              else if (kind === "Schedule") { if (go("schedules")) setLinkedSchedule(id); }
              else if (go(kind === "Testing" ? "tests" : "request")) void open(id, project);
            }} /> : projectPrompt("Select a project to review API contracts.")}
        </div>}
          <div className="dp-editor" hidden={!editor}>
            <div className="dp-editor-top">
              <Button variant="quiet" id="dp-show-explorer" className="dp-show-explorer" title="Show Explorer" aria-label="Show Explorer" onClick={showExplorer}><PanelLeftOpen size={16} /></Button>
              {project && <EditorTabs tabs={currentTabs.map((tab) => ({ id: tab.id, draft: { name: tab.name, method: tab.draft.method },
                dirty: modified.some(({ id }) => id === tab.id), saved: Boolean(tab.savedId) }))} active={current?.id} open={(id) => { void open(id); }}
                rename={canEdit && !writeInProgress ? renameTitle : undefined} close={(id) => guard([id], () => forget([id]))} closeMany={(ids) => guard(ids, () => forget(ids))}
                create={() => createRequest()} reorder={(sourceId, targetId) => setTabs((before) => reorderRequestTabs(before, sourceId, targetId))}
                createReason={!canEdit ? "An editor role is required." : writeInProgress ? "Wait for the workspace change to finish." : undefined} />}
            </div>
            {loading && <div role="status" className="dp-result-notice">Loading saved request…</div>}
            {!editor ? null : current && project ? <RequestEditor key={current.instance} tab={current} workspaceId={workspaceId} executionAvailable={executionAvailable}
              redirectLimit={agents.local ? 5 : externalExecution ? redirectLimit : 0}
              generateAi={() => { if (go("tests")) setAiEntries((before) => ({ ...before, [current.instance]: (before[current.instance] ?? 0) + 1 })); }}
              assistantAttachments={currentAssistantAttachments}
              update={update} issue={issues[current.id]} naming={titleName}
              rename={() => renameTitle(current.id)} save={save} saveAll={saveAll} saveAllReason={saveAllReason}
                send={() => { void send(); }} cancel={() => { void sends.current.get(current.id)?.cancel(); }} busy={busy.has(current.id)} saving={savingRequest === current.id}
              writeInProgress={writeInProgress} readOnly={writing}
              canEdit={canEdit} environments={environments} stale={replyIsStale(current, environmentKey)} split={split} setSplit={setSplit}
              layout={layout} setLayout={setPanelLayout} view={tool!} navigate={go} addToChain={addToChain}
              setUtility={setUtility}
              selectRequest={(requestSection) => patch(current.id, (tab) => ({ ...tab, requestSection }))}
              selectResponse={(responseSection) => patch(current.id, (tab) => ({ ...tab, responseSection }))}
              setResponseSearch={(responseSearch) => patch(current.id, (tab) => ({ ...tab, responseSearch }))}
              setResponsePretty={(responsePretty) => patch(current.id, (tab) => ({ ...tab, responsePretty }))} />
              : tool === "tests" && project && workspaceId && canEdit ? <div className="dp-tool-scroll"><div className="dp-tool-wrap">
                <div className="dp-pane-heading"><div><h2>AI test generation</h2><p>Select saved requests or provide API context.</p></div><ContractButton /></div>
                <AiTesting key={project.id} workspaceId={workspaceId} projectId={project.id} onImported={catalog.refresh} />
              </div></div>
              : catalog.pending && !project && workspace ? <div className="dp-blank" role="status">Loading projects…</div>
              : !project && catalog.error ? null
              : restore.loading ? <div className="dp-blank"><LoadingState>Restoring requests…</LoadingState></div>
              : <Blank title={project ? "No request open" : projectId ? "Project unavailable" : catalog.projects?.length === 0 ? "No projects yet" : "Choose a project"}
              action={project ? !canEdit && tool === "tests" ? <ContractButton /> : canEdit && <div className="flex flex-wrap justify-center gap-2"><Button variant="primary" onClick={() => createRequest()}>New request</Button>
                {development && <Button onClick={() => createRequest("Sandbox registration", undefined, true)}>Open sandbox example</Button>}</div>
                : <Button variant="primary" onClick={() => go("projects", "")}>Browse projects <ArrowRight size={14} /></Button>}>
              {project ? canEdit ? "Open a saved request from Explorer or start a draft." : "Open a saved request from Explorer. Viewers have read-only access."
                : "Select a project in your workspace to open the API client."}
            </Blank>}
            {workspaceId && accessible.filter((tab) => tab.instance === toolInstance || visitedTools.has(tab.instance)).map((tab) => <WorkbenchRequestTools key={tab.instance} tab={tab}
              aiEntry={aiEntries[tab.instance]} environmentKey={tab.projectId === project?.id ? environmentKey : ""}
              view={tab.instance === current?.instance ? tool : undefined} workspaceId={workspaceId}
              environment={tab.projectId === project?.id ? scopedEnvironment : undefined}
              ready={executionAvailable && tab.projectId === project?.id && environments.runnable} readOnly={!canEdit || writing} sandboxAvailable={development && !agents.local}
              onLoadExample={loadRegressionExample} onAccessError={onToolAccessError} onImported={catalog.refresh} />)}
            {utility && current && project && <RequestUtilityPanel tab={utility} select={setUtility} environment={environments.active} environmentError={environments.error}
              draft={current.draft} insert={canEdit && !writing ? (name, secret) => {
                const reference = `{{${name}}}`;
                if (secret) {
                  patch(current.id, (tab) => ({ ...changeDraft(tab, { headers: [...tab.draft.headers, { id: Math.max(0, ...tab.draft.headers.map(({ id }) => id)) + 1, key: "", value: reference }] }), requestSection: "headers" }));
                  go("request");
                } else {
                  const field = document.getElementById("dp-request-url") as HTMLInputElement | null;
                  const url = current.draft.url;
                  const start = field?.selectionStart ?? url.length;
                  const end = field?.selectionEnd ?? start;
                  patch(current.id, (tab) => changeDraft(tab, { url: url.slice(0, start) + reference + url.slice(end) }));
                  requestAnimationFrame(() => { field?.focus(); field?.setSelectionRange(start + reference.length, start + reference.length); });
                }
              } : undefined} close={closeUtility} showTests={() => go("tests")} />}
          </div>
        {!scopeBlocked && catalog.projects?.filter(({ id }) => visitedWorkflows.has(id)).map((owner) => <div className="dp-page-host dp-recovered-page dp-integrated-workflow"
          key={owner.id} hidden={section !== "chains" || owner.id !== project?.id}>
          <PlaygroundWorkflow sandboxAvailable={development && !agents.local} executionAvailable={executionAvailable}
            environmentControls={owner.id === project?.id ? <EnvironmentSelector catalog={environments} manage={() => go("environments")} /> : undefined} ref={(handle) => {
              if (!handle) { chains.current.delete(owner.id); return; }
              chains.current.set(owner.id, handle);
              const pending = pendingSteps.current.get(owner.id);
              pendingSteps.current.delete(owner.id);
              pending?.forEach((step) => handle.appendRequest(...step));
            }}
              workspaceId={workspaceId} projectId={owner.id} environmentDetails={owner.id === project?.id ? environments.active : undefined}
              readOnly={!canEdit || writing} environmentPending={owner.id !== project?.id || !environments.runnable}
            savedRequests={[...owner.requests, ...allCollections(owner).flatMap((folder) => folder.requests)].map((request) => ({ value: request.id, label: `${request.method ?? "Request"} ${request.name}` }))}
            addSaved={async (id) => {
              if (!canEdit || writing || owner.id !== project?.id) throw new Error("Select this project's workflow before adding a request.");
              const saved = await locateWorkspaceRequest(workspaceId!, owner.id, id);
              const chain = chains.current.get(owner.id);
              if (!chain) throw new Error("This workflow is no longer open.");
              chain.appendRequest(buildRequestDraft(tabFromSaved(owner.id, saved).draft), saved.name);
            }}
            environment={owner.id === project?.id ? scopedEnvironment : undefined}
            scopeKey={JSON.stringify([workspaceId, owner.id, owner.id === project?.id ? environmentKey : ""])} onAccessError={onToolAccessError} />
        </div>)}
        {section === "history" && workspaceId && !scopeBlocked && <div className="dp-page-host">
          <HistoryView key={workspaceId + "/" + historySeed} workspaceId={workspaceId} projects={catalog.projects ?? []} initialRun={historySeed === 0 ? initialRun : assistantRun}
            initialFilters={historyFilters ?? { ...emptyHistoryFilters, project: project?.id ?? projectId ?? "" }}
            saveFilters={setHistoryFilters} canEdit={canEdit} executionAvailable={executionAvailable && !agents.local} openEnvironment={(id) => go("environments", id)} openRequest={(projectId, requestId) => {
              const owner = catalog.projects?.find(({ id }) => id === projectId);
              if (owner && go("request", projectId)) void open(requestId, owner);
              if (!owner) report("The linked project is unavailable. Refresh projects and retry.", true);
            }} />
        </div>}
        {analyticsOpened && workspaceId && !scopeBlocked && <div className="dp-page-host" hidden={section !== "analytics"}>
          {project ? <AnalyticsView workspaceId={workspaceId} projectId={project.id} projects={catalog.projects ?? []}
            active={section === "analytics"} notify={notify} actions={{ canEdit, openRun: openRetainedExecution,
              openRequest: (id, tests) => { if (go(tests ? "tests" : "request")) void open(id, project); } }}
            chooseProject={(id) => go("analytics", id)} openHistory={(filters) => {
              if (go("history", filters.project)) { setAssistantRun(undefined); setHistoryFilters(filters); setHistorySeed((value) => value + 1); }
            }} />
            : projectPrompt("Select a project to review its execution metrics.")}
        </div>}
        {section === "notifications" && workspaceId && !scopeBlocked && <div className="dp-page-host">
          <NotificationCenter key={workspaceId} workspaceName={workspace?.name} workspaceId={workspaceId} open={openNotification} /></div>}
        {section === "schedules" && (workspaceId && project ? <div className="dp-page-host"><SchedulesView key={project.id}
          selectedId={linkedSchedule} configureAlert={configureAlert}
          workspaceId={workspaceId} projectId={project.id} canEdit={canEdit} owner={workspace?.role === "OWNER"}
          initialTarget={scheduleTarget?.projectId === project.id ? scheduleTarget.target : undefined} consumeTarget={() => setScheduleTarget(undefined)}
          openRun={openRetainedExecution} /></div>
          : projectPrompt("Select a project to manage its schedules."))}
        {section === "monitoring" && (workspaceId && project ? <div className="dp-page-host"><MonitoringView key={project.id}
          selectedId={linkedSchedule} configureAlert={configureAlert}
          workspaceId={workspaceId} projectId={project.id} canEdit={canEdit} owner={workspace?.role === "OWNER"}
          initialTarget={monitorTarget?.projectId === project.id ? monitorTarget.request : undefined} consumeTarget={() => setMonitorTarget(undefined)}
          openRun={openRetainedExecution} /></div>
          : projectPrompt("Select a project to manage its health monitors."))}
        {section === "chains" && !project && projectPrompt("Select a project to configure a workflow.")}
        <div className="dp-page-host" hidden={section !== "environments"}>
          <EnvironmentPanel key={project?.id ?? "none"} workspaceId={workspaceId} projectId={project?.id} projectName={project?.name}
            catalog={environments} readOnly={!canEdit || writing} onDirty={setEnvironmentDirty} onSaving={setEnvironmentSaving} workbench
            projectCount={catalog.projects?.length} projectLoading={catalog.pending} projectError={catalog.error}
            chooseProject={() => go("projects", "")} createProject={canEdit ? createProject : undefined}
            retryProjects={() => { catalog.refresh(); refreshWorkspaces(); }} onAccessError={onToolAccessError} />
        </div>
        {section === "openapi" && project && !scopeBlocked && <div className="dp-import-sources" role="group" aria-label="Import source">
          <Button variant="quiet" aria-pressed={importSource === "openapi"} onClick={() => setImportSource("openapi")}>OpenAPI</Button>
          <Button variant="quiet" aria-pressed={importSource === "postman"} onClick={() => setImportSource("postman")}>Postman</Button>
          <Button variant="quiet" aria-pressed={importSource === "curl"} onClick={() => setImportSource("curl")}>cURL</Button>
          <Button variant="quiet" aria-pressed={importSource === "source"} onClick={() => setImportSource("source")}>Source Code</Button>
        </div>}
        {section === "openapi" && project && workspaceId && !scopeBlocked && importSource === "source" && <div className="dp-page-host">
          <SourceImport key={project.id} workspaceId={workspaceId} projectId={project.id} github={githubReturn} readOnly={!canEdit || writing}
            projects={(catalog.projects ?? []).map(({ id, name, collections }) => ({ id, name, folders: collectionPathOptions(collections) }))}
            refresh={catalog.refresh} saved={(id, target, tests) => {
              const owner = catalog.projects?.find((entry) => entry.id === target);
              if (owner && go(tests ? "tests" : "request", target)) void open(id, owner);
            }} />
        </div>}
        {section === "openapi" && project && workspaceId && !scopeBlocked && importSource === "curl" && <div className="dp-page-host">
          <CurlImport key={project.id} workspaceId={workspaceId} projectId={project.id} readOnly={!canEdit || writing}
            folders={collectionPathOptions(project.collections)} saved={async (id) => {
              catalog.refresh();
              if (go("tests")) await open(id, project);
            }} />
        </div>}
        {section === "openapi" && project && workspaceId && !scopeBlocked && importSource === "postman" && <div className="dp-page-host">
          <PostmanImport key={project.id} workspaceId={workspaceId} projectId={project.id} readOnly={!canEdit || writing}
            projects={(catalog.projects ?? []).map((entry) => ({ ...entry, folders: collectionPathOptions(entry.collections) }))}
            imported={(mode, id) => { if (mode === "collection") catalog.refresh(); else if (id === project.id) environments.retry(); }} />
        </div>}
        {!scopeBlocked && catalog.projects?.filter(({ id }) => visitedImports.has(id)).map((owner) => <div
          className="dp-page-host dp-recovered-page" key={`import-${owner.id}`} hidden={section !== "openapi" || importSource !== "openapi" || project?.id !== owner.id}>
          <OpenApiImport projectName={owner.name} projectId={owner.id} workspaceId={workspaceId} folders={collectionPathOptions(owner.collections)}
            onImported={catalog.refresh} readOnly={!canEdit || writing} onApply={applyOperation} onReview={reviewImport} onAccessError={onToolAccessError} />
        </div>)}
        {managementOpened && <div className="dp-page-host" hidden={section !== "settings" && section !== "account"}>
          <ManagementView accountPage={section === "account"} workspace={scopeBlocked ? undefined : workspace} account={account} ciSetup={ciSetup}
            alertTarget={alertTarget} clearTarget={() => setAlertTarget(undefined)} showInvitations={showInvitations} clearInvitations={() => setShowInvitations(false)}
            accountProps={{ googleEnabled, notice: accountNotice, beforeLeave: mayLeaveWorkbench, onNameChange: updateName, onDirty: setProfileDirty }}
            changed={refreshWorkspaces} onTeamDirty={setTeamDirty} onAccessError={onToolAccessError} retryAccount={() => router.refresh()}
            editorSettings={<AutoSaveSettings preference={autoSave} change={setAutoSave} />}
            appearance={<div className="dp-settings-detail"><Dropdown label="Color theme" value={theme} options={themeOptions} onChange={chooseTheme} />
              <p>System follows your device’s color scheme.</p></div>} />
        </div>}
        {section === "openapi" && !project && projectPrompt("Select a project for the imported draft.")}
      </main>
      {workspaceId && project && assistantHere && <AssistantPanel key={project.id} workspaceId={workspaceId} projectId={project.id}
        open={assistantHere.open} close={closeAssistant} entry={assistantHere.entry} currentAttachments={currentAssistantAttachments}
        openReference={(target) => { void openAssistantReference(target); }} afterApply={catalog.refresh}
        requestBefore={current && { method: current.draft.method, url: current.draft.url.split("?")[0] }} />}
    </div>
    <footer className="dp-footer"><span><ShieldCheck size={13} aria-hidden="true" />{agents.local ? "Local Agent · " + (agents.device?.name ?? "Unavailable") : externalExecution ? "Authorized API execution" : development ? "Local sandbox execution" : "Execution unavailable"}</span>
      <div className="min-w-0">{modified.length > 0 && <span>{modified.length} unsaved {modified.length === 1 ? "tab" : "tabs"}</span>}
        {footerScope && <span className="dp-footer-scope min-w-0 overflow-hidden" title={footerScope}>{footerScope}</span>}
        {workspace?.role === "VIEWER" && <span className="dp-footer-role" title="Viewer · Read-only">Read-only</span>}
        <span><GitBranch size={12} aria-hidden="true" />{viewLabel}</span></div>
    </footer>
    {help && <Dialog title="About API Testing Studio" close={() => setHelp(false)} restoreFocus
      description="Build and test API requests in your workspace. In the API client, use Ctrl K to find requests, Ctrl Enter to send, Ctrl S to save and Ctrl Shift S to save all modified saved requests.">
      <div className="dp-dialog-actions"><Button data-initial-focus onClick={() => setHelp(false)}>Done</Button></div>
    </Dialog>}
    {dialog && <WorkspaceDialog dialog={dialog.config} collections={dialog.collectionOptions ?? (dialog.project ? allCollections(dialog.project) : [])} initialCollection={dialog.folder ?? null}
      collectionLabel="Destination folder" appearance="workbench" onClose={() => setDialog(undefined)} />}
    {choice && <DraftDecision choice={choice} tabs={modified.map((tab) => accessible.find(({ id }) => id === tab.id) ?? tab)} projects={catalog.projects ?? []} titleEdit={titleEdit} canEdit={canEdit}
      close={() => setChoice(undefined)} save={saveClosing} />}
    {assistantReference && project && assistantReference.key.startsWith(`${project.id}/`) && <Dialog title={assistantReference.name}
      description="Current saved definition summary" close={() => setAssistantReference(undefined)} restoreFocus>
      {assistantReference.error ? <Notice tone="error">{assistantReference.error}</Notice> : assistantReference.evidence
        ? <CodeViewer json text={JSON.stringify(assistantReference.evidence, null, 2)} /> : <p role="status">Loading saved definition…</p>}
    </Dialog>}
  </div></AssistantEntryContext.Provider></ScheduleEntryContext.Provider></MonitorEntryContext.Provider></SuccessFeedback.Provider></ContractsContext.Provider><AgentDialogs /></AgentContext.Provider>;
}

function WorkbenchShortcuts({ enabled, editor, find, save, saveAll, send }: {
  enabled: boolean; editor: boolean; find: () => void; save: () => void; saveAll: () => void; send: () => Promise<void>;
}) {
  useEffect(() => {
    if (!enabled) return;
    function key(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented || event.repeat || event.isComposing ||
        document.querySelector("dialog[open]") || event.target instanceof Element && event.target.closest(".dp-inline-name, [role='menu']")) return;
      if (event.key.toLowerCase() === "s" && event.shiftKey) { event.preventDefault(); saveAll(); return; }
      if (!editor) return;
      if (event.key.toLowerCase() === "k") { event.preventDefault(); find(); }
      if (event.key.toLowerCase() === "s") { event.preventDefault(); save(); }
      if (event.key === "Enter" && event.target instanceof Element &&
        event.target.closest(".dp-active-editor") && !event.target.closest(".cm-editor, textarea, [role='separator'], select, input[type=number], [contenteditable=true]")) {
        event.preventDefault(); void send();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [enabled, editor, find, save, saveAll, send]);
  return null;
}

function DraftDecision({ choice, tabs, projects, titleEdit, canEdit, close, save }: {
  choice: Choice; tabs: RequestTab[]; projects: ProjectSummary[]; titleEdit?: { id: string; value: string }; canEdit: boolean;
  close: () => void; save: (items: { id: string; name: string; folder: string | null }[]) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submitted = useRef(false);
  const drafts = tabs.filter(({ id }) => choice.ids.includes(id));
  const lackingProject = drafts.some((tab) => !projects.some(({ id }) => id === tab.projectId));
  return <Dialog title={choice.title} description={choice.description} close={() => { if (!submitted.current) close(); }} locked={pending} restoreFocus>
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (submitted.current || lackingProject || !canEdit || !drafts.length) return;
      const values = new FormData(event.currentTarget);
      submitted.current = true; setPending(true); setError("");
      try { await save(drafts.map((tab) => ({ id: tab.id, name: String(values.get(tab.id) ?? (titleEdit?.id === tab.id ? titleEdit.value : tab.name)),
        folder: String(values.get(`folder-${tab.id}`) ?? tab.folderId ?? "") || null }))); }
      catch (problem) { setError(message(problem, "Could not finish saving. Your drafts are still open.")); }
      finally { submitted.current = false; setPending(false); }
    }}>
      <div className="dp-close-names">{drafts.map((tab) => {
        const owner = projects.find(({ id }) => id === tab.projectId);
        const name = titleEdit?.id === tab.id ? titleEdit.value : tab.name;
        const needsName = !name.trim() || (!tab.savedId && name === "Untitled request");
        const needsFolder = tab.folderId !== undefined && (!owner || !allCollections(owner).some(({ id }) => id === tab.folderId));
        if (!needsName && !needsFolder) return <p key={tab.id} className="text-sm text-secondary">{owner ? `${owner.name} / ` : ""}{name}</p>;
        return <fieldset key={tab.id} disabled={pending} className="grid gap-1">
          <legend className="text-secondary">{owner?.name}</legend>
          {needsName ? <label className="dp-field">Request name <input className="studio-control" name={tab.id} required maxLength={100}
            defaultValue={name} /></label> : <p className="text-sm text-secondary">{name}</p>}
          {needsFolder && <label className="dp-field">Folder <select className="studio-control" name={`folder-${tab.id}`}
            defaultValue="">
            <option value="">Project root</option>
            {owner && allCollections(owner).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>}
        </fieldset>;
      })}</div>
      {error && <p role="alert" className="dp-field-error">{error}</p>}
      <div className="dp-dialog-actions dp-close-actions">
        <Button data-initial-focus disabled={pending} onClick={close}>Cancel</Button>
        <Button variant="danger" disabled={pending} onClick={() => { close(); choice.finish(); }}>Don&apos;t Save</Button>
        {!!drafts.length && <ActionButton type="submit" variant="primary" reason={pending ? "Saving requests." : !canEdit ? "An editor role is required."
          : lackingProject ? "Each request needs an available project before saving." : undefined}>{pending ? "Saving…" : choice.saveLabel}</ActionButton>}
      </div>
    </form>
  </Dialog>;
}
