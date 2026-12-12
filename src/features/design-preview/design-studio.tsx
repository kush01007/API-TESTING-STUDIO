/** Purpose: Coordinates the isolated desktop shell, scoped sample catalog and in-memory drafts. */

"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type SetStateAction } from "react";
import { ArrowRight, Braces, ChevronRight, CircleHelp, FlaskConical, GitBranch, Globe2, LayoutGrid, Moon, PanelLeftOpen, Plus, Settings2, ShieldCheck, Sun, Upload, Waypoints, Workflow } from "lucide-react";
import { Button, Dropdown } from "@/features/playground/workspace-controls";
import { ActionMenu } from "@/features/workbench/action-menu";
import { chooseTheme, currentTheme, subscribeToTheme, type ThemePreference } from "@/features/playground/workspace-theme";
import { defaultTabs, demoProjects, emptyDraft, environments, fixture, readScope, workspaces, type Folder, type Draft, type Environment, type Project, type Reply, type SavedRequest, type Scenario, type Scope, type View } from "./demo-data";
import { EditorTabs, Explorer, type ExplorerNaming } from "@/features/workbench/explorer";
import { ProjectsView, SettingsView, settingsViews, type ActivityEntry } from "./management-views";
import { EnvironmentsView } from "./environment-view";
import { chainStep, starterChain, WorkflowView, type ChainStep } from "./workflow-view";
import { ImportView, type ImportedRequest, type ImportOperation } from "./import-view";
import { Blank, CloseTabsDialog, Dialog, Divider, MoveRequestDialog, PromptDialog, Toast, type Notify, type Prompt } from "./preview-controls";
import { EditorNav, Panels, RequestToolbar, UtilityPanel, defaultPanelSplit, editorViews, type ConfigTab, type PanelLayout, type ResponseTab, type UtilityTab } from "./request-editor";
import { RegressionView, TestingView } from "./testing-views";
import { useLayoutPreference, useUnsavedPage, within } from "./preview-interactions";
import "@/features/workbench/workbench.css";

const navigation = [
  { id: "projects", label: "Projects", icon: LayoutGrid },
  { id: "apis", label: "APIs", icon: Braces },
  { id: "testing", label: "Testing", icon: FlaskConical },
  { id: "workflows", label: "Workflows", icon: Workflow },
  { id: "environments", label: "Environments", short: "Envs", icon: Globe2 },
  { id: "import", label: "Import", icon: Upload },
  { id: "workspace", label: "Manage", icon: Settings2 },
] as const;
const titles: Record<View, string> = {
  apis: "API Client", projects: "Projects", testing: "Testing", regression: "Regression", workflows: "Workflows", environments: "Environments",
  import: "OpenAPI import", workspace: "Workspace settings", members: "Members", invitations: "Invitations", activity: "Activity", account: "Account settings",
  authentication: "Authentication", security: "Security", sessions: "Sessions",
};
type OpenState = {
  draft: Draft; reply: Reply; config: ConfigTab; response: ResponseTab; pretty: boolean; dirty: boolean;
  folder?: string; revision: number; replyRevision?: number; busy?: boolean; hasSent?: boolean; validation?: "url" | "body";
  checkpoint: Draft;
};
type TabGroup = { ids: string[]; active?: string };
type NameDraft = { initial: string; value: string };
const EMPTY_GROUP: TabGroup = { ids: [] };
const EMPTY_CHAIN: ChainStep[] = [];

function tabState(draft: Draft, reply: Reply = { kind: "empty" }, folder?: string): OpenState {
  return { draft, checkpoint: draft, reply, folder, config: "body", response: "body", pretty: true, dirty: false, revision: 0, replyRevision: 0 };
}

function activityEntry(message: string, detail: string): ActivityEntry {
  return { id: crypto.randomUUID(), at: Date.now(), message, detail };
}

export function DesignStudio({ initialScope }: { initialScope: Scope }) {
  const [scope, setScope] = useState(initialScope);
  const [catalog, setCatalog] = useState(demoProjects);
  const [workspaceChoices, setWorkspaceChoices] = useState(workspaces);
  const [tabGroups, setTabGroups] = useState<Record<string, TabGroup>>({ commerce: { ids: defaultTabs, active: "register" } });
  const [tabs, setTabs] = useState<Record<string, OpenState>>(() => Object.fromEntries(demoProjects[0].folders.flatMap((folder) =>
    folder.requests.filter(({ id }) => defaultTabs.includes(id)).map((request) => [request.id,
      tabState(request.draft, request.id === "register" ? fixture(request.draft, request) : undefined, folder.id)]))));
  const [selectedEnvironments, setEnvironments] = useState<Record<string, string>>({});
  const [environmentPresets, setEnvironmentPresets] = useState<Record<string, Environment[]>>({});
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [selectedFolders, setSelectedFolders] = useState<Record<string, string>>({});
  const [explorerNames, setExplorerNames] = useState<Record<string, NameDraft & { edit: ExplorerNaming }>>({});
  const [projectNames, setProjectNames] = useState<Record<string, NameDraft>>({});
  const [tabNames, setTabNames] = useState<Record<string, NameDraft & { fromTab: boolean }>>({});
  const [editedTestTabs, setEditedTestTabs] = useState<Record<string, boolean>>({});
  const [move, setMove] = useState<{ request: SavedRequest; folder: Folder } | null>(null);
  const [utility, setUtility] = useState<UtilityTab | null>(null);
  const [explorerMode, setExplorerMode] = useLayoutPreference("explorer", "auto", (value) => value === "auto" || value === "closed");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [explorerWidth, setExplorerWidth] = useLayoutPreference("explorerWidth", 256, (value) => within(value, 238, 350));
  const [split, setSplit] = useLayoutPreference("split", defaultPanelSplit, (value) => within(value, 26, 74));
  const [panelPreference, setPanelPreference] = useLayoutPreference("panels", "split", (value) => ["split", "request-collapsed", "response-collapsed"].some((option) => option === value));
  const [maximized, setMaximized] = useState<"request-max" | "response-max" | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [closing, setClosing] = useState<{ projectId: string; ids: string[] } | null>(null);
  const [preview, setPreview] = useState("");
  const [toast, setToast] = useState<{ text: string; tone: "success" | "error" | "info"; undo?: () => void } | null>(null);
  const [chains, setChains] = useState<Record<string, ChainStep[]>>({ commerce: starterChain });
  const [runningChains, setRunningChains] = useState<Record<string, boolean>>({});
  const [profile, setProfile] = useState("Maya Chen");
  const [activity, setActivity] = useState<Record<string, ActivityEntry[]>>({});
  const theme = useSyncExternalStore<ThemePreference>(subscribeToTheme, currentTheme, () => "system");
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const toastPause = useRef({ pointer: false, focus: false });
  const shell = useRef<HTMLDivElement>(null);

  const projects = catalog.filter(({ workspace }) => workspace === scope.workspace);
  const project = projects.find(({ id }) => id === scope.project);
  const workspaceName = workspaceChoices.find(({ value }) => value === scope.workspace)?.label ?? "Workspace";
  const group = project ? tabGroups[project.id] ?? EMPTY_GROUP : EMPTY_GROUP;
  const active = group.active;
  const current = active ? tabs[active] : undefined;
  const explorerName = explorerNames[scope.project];
  const explorerNaming = explorerName?.edit ?? null;
  const titleNaming = active ? tabNames[active] : undefined;
  const savedRequests = new Map(catalog.flatMap((item) => item.folders).flatMap(({ requests }) => requests.map((request) => [request.id, request])));
  const saved = active ? savedRequests.get(active) : undefined;
  const folder = project?.folders.find((item) => item.id === current?.folder || item.requests.some(({ id }) => id === active));
  const selectedFolder = project?.folders.find(({ id }) => id === selectedFolders[project.id]) ?? folder ?? project?.folders[0];
  const environment = selectedEnvironments[scope.project] ?? (project ? "staging" : "");
  const presets = project ? environmentPresets[scope.project] ?? environments : [];
  const staleResponse = Boolean(current?.reply.kind === "response" && current.replyRevision !== current.revision);
  const editor = editorViews.some((view) => view === scope.view);
  const management = settingsViews.includes(scope.view);
  const showRequestPath = editor && Boolean(project && (current || selectedFolder));
  const pathFolder = current ? folder : selectedFolder;
  const pathRequests = [
    ...(pathFolder?.requests.map(({ id, draft }) => ({ value: id, label: tabs[id]?.draft.name ?? draft.name })) ?? []),
    ...group.ids.flatMap((id) => {
      const tab = tabs[id];
      return tab && tab.folder === pathFolder?.id && !savedRequests.has(id) ? [{ value: id, label: tab.draft.name }] : [];
    }),
  ];
  const layout = maximized ?? panelPreference;
  const unsavedRequests = Object.keys(tabs).filter(tabIsDirty).length;
  useUnsavedPage(unsavedRequests > 0 || [...Object.values(explorerNames), ...Object.values(projectNames), ...Object.values(tabNames)].some(({ value, initial }) => value !== initial));

  function setLayout(next: PanelLayout) {
    if (next === "request-max" || next === "response-max") setMaximized(next);
    else { setMaximized(null); if (next !== "split" || !maximized) setPanelPreference(next); }
  }

  function invalidateProjectRequests(projectId: string) {
    const ids = tabGroups[projectId]?.ids ?? [];
    setTabs((items) => {
      const next = { ...items };
      for (const id of ids) if (next[id]) next[id] = { ...next[id], revision: next[id].revision + 1 };
      return next;
    });
  }

  function setEnvironment(projectId: string, id: string) {
    const previous = selectedEnvironments[projectId] ?? "staging";
    if (id === previous) return;
    setEnvironments((values) => ({ ...values, [projectId]: id }));
    invalidateProjectRequests(projectId);
  }

  function setPresets(projectId: string, items: Environment[]) {
    const id = selectedEnvironments[projectId] ?? "staging";
    const before = (environmentPresets[projectId] ?? environments).find(({ value }) => value === id);
    const after = items.find(({ value }) => value === id);
    if (before?.host !== after?.host || before?.variables !== after?.variables) invalidateProjectRequests(projectId);
    setEnvironmentPresets((values) => ({ ...values, [projectId]: items }));
  }

  function setChain(projectId: string, update: SetStateAction<ChainStep[]>) {
    setChains((items) => ({ ...items, [projectId]: typeof update === "function" ? update(items[projectId] ?? EMPTY_CHAIN) : update }));
  }

  function showExplorer() {
    if (window.matchMedia("(max-width: 760px)").matches) setDrawerOpen(true);
    else setExplorerMode("auto");
  }

  function hideExplorer() {
    if (window.matchMedia("(max-width: 760px)").matches) setDrawerOpen(false);
    else setExplorerMode("closed");
  }

  useEffect(() => {
    const activeTimers = timers.current;
    const pop = () => { setScope(readScope(new URLSearchParams(location.search))); setSearch(""); setDrawerOpen(false); };
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("popstate", pop);
      activeTimers.forEach(clearTimeout);
      clearTimeout(toastTimer.current);
    };
  }, []);

  function navigate(view: View, projectId = scope.project, workspace = scope.workspace) {
    const next = { view, project: projectId, workspace };
    if (scope.view === view && scope.project === projectId && scope.workspace === workspace) return;
    if (scope.project !== projectId || scope.workspace !== workspace) { setSearch(""); setDrawerOpen(false); }
    setUtility(null);
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(next)) url.searchParams.set(key, value);
    window.history.pushState(null, "", url);
    setScope(next);
  }

  function dismissToast() {
    clearTimeout(toastTimer.current);
    toastPause.current = { pointer: false, focus: false };
    setToast(null);
  }

  const notify: Notify = (text, tone = "success", undo) => {
    clearTimeout(toastTimer.current);
    toastPause.current = { pointer: false, focus: false };
    setToast((previous) => previous?.text === text && previous.tone === tone && previous.undo === undo ? previous : { text, tone, undo });
    toastTimer.current = setTimeout(dismissToast, undo ? 8000 : tone === "error" ? 6500 : 4200);
  };

  function pauseToast(source: "pointer" | "focus", paused: boolean) {
    toastPause.current[source] = paused;
    clearTimeout(toastTimer.current);
    if (toast && !toastPause.current.pointer && !toastPause.current.focus) {
      toastTimer.current = setTimeout(dismissToast, toast.undo ? 8000 : toast.tone === "error" ? 6500 : 4200);
    }
  }

  function record(message: string, detail: string) {
    const entry = activityEntry(message, detail);
    setActivity((items) => ({ ...items, [scope.workspace]: [entry, ...(items[scope.workspace] ?? [])] }));
  }

  function importOperations(projectId: string, folderId: string, operations: ImportOperation[]): ImportedRequest {
    const requests = operations.map((operation) => ({ id: crypto.randomUUID(), draft: {
      ...emptyDraft, name: operation.name, method: operation.method, url: `{{baseUrl}}${operation.path}`,
    } }));
    const newFolder = { id: crypto.randomUUID(), name: "OpenAPI imports", requests };
    changeProject(projectId, (item) => ({ ...item, folders: item.folders.some(({ id }) => id === folderId)
      ? item.folders.map((folder) => folder.id === folderId ? { ...folder, requests: [...folder.requests, ...requests] } : folder)
      : [...item.folders, newFolder] }));
    const targetFolder = folderId || newFolder.id;
    reveal(projectId, targetFolder);
    selectFolder(projectId, targetFolder);
    record("OpenAPI requests imported", `${requests.length} into ${projects.find(({ id }) => id === projectId)?.name ?? "demo project"}`);
    return { projectId, requestId: requests[0].id };
  }

  function openImportedRequest({ projectId, requestId }: ImportedRequest) {
    const target = projects.find(({ id }) => id === projectId);
    if (!target || !target.folders.some(({ requests }) => requests.some(({ id }) => id === requestId))) return;
    openTab(requestId, target, undefined, undefined, true);
    focusControl(`dp-request-tab-${requestId}`);
  }

  function changeProject(id: string, update: (entry: Project) => Project) {
    setCatalog((items) => items.map((entry) => entry.id === id ? update(entry) : entry));
  }

  function changeFolder(projectId: string, folderId: string, update: (entry: Folder) => Folder) {
    changeProject(projectId, (entry) => ({ ...entry, folders: entry.folders.map((item) => item.id === folderId ? update(item) : item) }));
  }

  function reveal(...ids: string[]) {
    setCollapsed((current) => new Set([...current].filter((entry) => !ids.includes(entry))));
  }

  function selectFolder(projectId: string, folderId: string) {
    setSelectedFolders((items) => ({ ...items, [projectId]: folderId }));
  }

  function focusControl(id: string, fallback?: string) {
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (target?.getClientRects().length) target.focus();
      else if (fallback) document.getElementById(fallback)?.focus();
    });
  }

  function openTab(id: string, target = project, source?: SavedRequest, folderId?: string, goToRequest = false) {
    if (!target) return;
    const owner = target.folders.find(({ requests }) => requests.some((item) => item.id === id));
    const request = source ?? owner?.requests.find((item) => item.id === id);
    const nextFolder = folderId ?? owner?.id;
    if (nextFolder) selectFolder(target.id, nextFolder);
    setTabs((items) => items[id] ? items : { ...items, [id]: tabState(request?.draft ?? emptyDraft, undefined, nextFolder) });
    setTabGroups((groups) => {
      const ids = groups[target.id]?.ids ?? [];
      return { ...groups, [target.id]: { ids: ids.includes(id) ? ids : [...ids, id], active: id } };
    });
    setDrawerOpen(false);
    if (goToRequest || !editor || project?.id !== target.id) navigate("apis", target.id, target.workspace);
  }

  function openProject(id: string) {
    const item = projects.find((entry) => entry.id === id);
    if (!item) return;
    const first = item.folders.find((entry) => entry.requests.length)?.requests[0];
    if (!tabGroups[id] && first) openTab(first.id, item);
    else navigate("apis", id);
  }

  function openBreadcrumbFolder(id: string) {
    const target = project?.folders.find((entry) => entry.id === id);
    if (!project || !target) return;
    selectFolder(project.id, id);
    reveal(project.id, id);
    if (id === pathFolder?.id) return;
    const requestId = group.ids.find((key) => tabs[key]?.folder === id) ?? target.requests[0]?.id;
    if (requestId) openTab(requestId, project, undefined, id);
    else setTabGroups((groups) => ({ ...groups, [project.id]: { ids: group.ids } }));
  }

  function newRequest(folderId?: string) {
    if (project) openTab(crypto.randomUUID(), project, undefined, folderId ?? selectedFolder?.id);
  }

  function removeTabs(projectId: string, ids: string[]) {
    const removing = new Set(ids);
    ids.forEach((id) => { clearTimeout(timers.current.get(id)); timers.current.delete(id); });
    setTabs((items) => Object.fromEntries(Object.entries(items).filter(([id]) => !removing.has(id))));
    setTabNames((items) => Object.fromEntries(Object.entries(items).filter(([id]) => !removing.has(id))));
    setEditedTestTabs((items) => Object.fromEntries(Object.entries(items).filter(([id]) => !removing.has(id))));
    setTabGroups((groups) => {
      const previous = groups[projectId] ?? EMPTY_GROUP;
      const remaining = previous.ids.filter((id) => !removing.has(id));
      const next = previous.active && !removing.has(previous.active) ? previous.active
        : remaining[Math.min(Math.max(0, previous.ids.indexOf(previous.active ?? "")), remaining.length - 1)];
      return { ...groups, [projectId]: { ids: remaining, active: next } };
    });
  }

  function requestClose(ids: string[]) {
    if (!project || !ids.length) return;
    if (ids.some(tabIsDirty)) { setClosing({ projectId: project.id, ids }); return; }
    finishClosing(project.id, ids);
    const id = ids[0];
    if (ids.length === 1 && tabs[id] && !tabs[id].busy && savedRequests.has(id)) notify("Request tab closed", "info", () => {
      openTab(id, project);
      focusControl(`dp-request-tab-${id}`);
    });
  }

  function finishClosing(projectId: string, ids: string[]) {
    setClosing(null);
    const previous = tabGroups[projectId] ?? EMPTY_GROUP;
    const remaining = previous.ids.filter((id) => !ids.includes(id));
    const next = previous.active && remaining.includes(previous.active) ? previous.active
      : remaining[Math.min(Math.max(0, previous.ids.indexOf(previous.active ?? "")), remaining.length - 1)];
    if (ids.length) removeTabs(projectId, ids);
    if (project?.id !== projectId) return;
    if (next) focusControl(`dp-request-tab-${next}`);
    else requestAnimationFrame(() => shell.current?.querySelector<HTMLElement>(".dp-new-tab")?.focus());
  }

  function requestIsDirty(id: string) {
    const name = tabNames[id];
    return Boolean(tabs[id]?.dirty || name && name.value !== name.initial);
  }

  function tabIsDirty(id: string) {
    return requestIsDirty(id) || Boolean(editedTestTabs[id]);
  }

  function patchTab(id: string | undefined, patch: Partial<OpenState>) {
    if (id) setTabs((items) => items[id] ? { ...items, [id]: { ...items[id], ...patch } } : items);
  }

  function update(patch: Partial<Draft>) {
    if (!active || !current) return;
    const draft = { ...current.draft, ...patch };
    if (JSON.stringify(draft) === JSON.stringify(current.draft)) return;
    patchTab(active, { draft, dirty: JSON.stringify(draft) !== JSON.stringify(current.checkpoint),
      validation: patch.url !== undefined || patch.body !== undefined || patch.format !== undefined ? undefined : current.validation,
      revision: current.revision + 1 });
  }

  function send(scenario: Scenario = "success") {
    if (!active || !current || timers.current.has(active)) return;
    const id = active;
    let validation: OpenState["validation"];
    if (!current.draft.url.trim()) validation = "url";
    else if (current.draft.format === "json" && current.draft.body.trim()) {
      try { JSON.parse(current.draft.body); } catch { validation = "body"; }
    }
    if (validation) {
      patchTab(id, { validation, config: validation === "body" ? "body" : current.config });
      if (validation === "body") {
        navigate("apis");
        if (layout === "response-max" || layout === "request-collapsed") { setMaximized(null); setPanelPreference("split"); }
        requestAnimationFrame(() => shell.current?.querySelector<HTMLElement>('[aria-label="JSON request body"]')?.focus());
      } else focusControl("dp-request-url");
      return;
    }
    const reply = fixture(current.draft, saved, scenario);
    patchTab(id, { busy: true, validation: undefined });
    timers.current.set(id, setTimeout(() => {
      timers.current.delete(id);
      patchTab(id, { busy: false, hasSent: true, reply, replyRevision: current.revision });
    }, 950));
  }

  function cancelSend() {
    if (!active || !timers.current.has(active)) return;
    clearTimeout(timers.current.get(active));
    timers.current.delete(active);
    patchTab(active, { busy: false });
    notify("Simulated request canceled", "info");
    focusControl("dp-send");
  }

  function inspectResponse() {
    navigate("apis");
    if (layout === "request-max" || layout === "response-collapsed") { setMaximized(null); setPanelPreference("split"); }
    requestAnimationFrame(() => {
      const response = document.getElementById("dp-response-heading");
      response?.focus({ preventScroll: true });
      response?.scrollIntoView({ block: "nearest" });
    });
  }

  function renameRequest(id: string, name: string) {
    const owner = project?.folders.find(({ requests }) => requests.some((item) => item.id === id));
    const previousName = savedRequests.get(id)?.draft.name ?? tabs[id]?.draft.name;
    if (previousName === name) return;
    if (project && owner) changeFolder(project.id, owner.id, (entry) => ({ ...entry, requests: entry.requests.map((item) =>
      item.id === id ? { ...item, draft: { ...item.draft, name } } : item) }));
    if (tabs[id]) patchTab(id, { draft: { ...tabs[id].draft, name },
      checkpoint: owner ? { ...tabs[id].checkpoint, name } : tabs[id].checkpoint, dirty: !owner || tabs[id].dirty });
    notify("Request renamed");
  }

  function startTitleNaming(id: string, fromTab = false) {
    if (!tabs[id]) return;
    if (active !== id) openTab(id);
    const name = tabs[id].draft.name;
    setTabNames((items) => items[id] ? items : { ...items, [id]: { fromTab, initial: name, value: name } });
  }

  function closeTitleNaming(restoreFocus: boolean) {
    if (!active || !titleNaming) return;
    if (restoreFocus) focusControl(titleNaming.fromTab ? `dp-request-tab-${active}` : "dp-rename-current-request");
    setTabNames((items) => {
      const next = { ...items };
      delete next[active];
      return next;
    });
  }

  function startExplorerNaming(edit: ExplorerNaming) {
    if (!project) return;
    const start = () => {
      if (edit.kind === "new-request" || edit.kind === "new-folder") {
        setSearch("");
        reveal(project.id, ...(edit.kind === "new-request" && edit.folderId ? [edit.folderId] : []));
      }
      const name = edit.kind === "rename-folder" ? project.folders.find(({ id }) => id === edit.id)?.name
        : edit.kind === "rename-request" ? savedRequests.get(edit.id)?.draft.name : "";
      setExplorerNames((items) => ({ ...items, [project.id]: { edit, initial: name ?? "", value: name ?? "" } }));
    };
    if (explorerName && explorerName.initial !== explorerName.value) {
      setPrompt({ title: "Discard the unfinished name?", description: "The current Explorer name has unsaved edits.", action: "Discard and continue", danger: true, run: start });
    } else start();
  }

  function closeExplorerNaming(restoreFocus: boolean) {
    if (restoreFocus && explorerNaming) {
      const id = "id" in explorerNaming ? `dp-resource-${explorerNaming.id}`
        : explorerNaming.kind === "new-folder" ? "dp-new-explorer-folder" : "dp-new-explorer-request";
      focusControl(id, "dp-new-explorer-request");
    }
    clearExplorerName(scope.project);
  }

  function clearExplorerName(projectId: string) {
    setExplorerNames((items) => {
      const next = { ...items };
      delete next[projectId];
      return next;
    });
  }

  function commitExplorerName(name: string) {
    if (!project || !explorerNaming) return;
    closeExplorerNaming(explorerNaming.kind !== "new-folder" && explorerNaming.kind !== "new-request");
    if (explorerNaming.kind === "rename-request") renameRequest(explorerNaming.id, name);
    if (explorerNaming.kind === "rename-folder") {
      changeFolder(project.id, explorerNaming.id, (entry) => ({ ...entry, name }));
      notify("Folder renamed");
    }
    if (explorerNaming.kind === "new-folder") {
      const id = crypto.randomUUID();
      changeProject(project.id, (entry) => ({ ...entry, folders: [...entry.folders, { id, name, requests: [] }] }));
      selectFolder(project.id, id);
      focusControl(`dp-resource-${id}`);
      notify("Folder created");
    }
    if (explorerNaming.kind === "new-request") {
      const folderId = explorerNaming.folderId ?? crypto.randomUUID();
      const request = { id: crypto.randomUUID(), draft: { ...emptyDraft, name } };
      changeProject(project.id, (entry) => ({ ...entry, folders: explorerNaming.folderId
        ? entry.folders.map((item) => item.id === folderId ? { ...item, requests: [...item.requests, request] } : item)
        : [...entry.folders, { id: folderId, name: "General", requests: [request] }] }));
      openTab(request.id, project, request, folderId);
      focusControl(`dp-request-tab-${request.id}`);
      notify("Request created");
    }
  }

  function moveRequest(target: string) {
    if (!project || !move || !project.folders.some(({ id }) => id === target && id !== move.folder.id)) return;
    const { request, folder: source } = move;
    changeProject(project.id, (entry) => ({ ...entry, folders: entry.folders.map((item) => {
      if (item.id === source.id) return { ...item, requests: item.requests.filter(({ id }) => id !== request.id) };
      return item.id === target ? { ...item, requests: [...item.requests, request] } : item;
    }) }));
    patchTab(request.id, { folder: target });
    selectFolder(project.id, target);
    reveal(project.id, target);
    setMove(null);
    focusControl(`dp-resource-${request.id}`, "dp-new-explorer-request");
    notify("Request moved", "success", () => {
      changeProject(project.id, (entry) => {
        const from = entry.folders.find(({ id }) => id === target);
        const moving = from?.requests.find(({ id }) => id === request.id);
        if (!moving || !entry.folders.some(({ id }) => id === source.id)) return entry;
        const index = source.requests.findIndex(({ id }) => id === request.id);
        return { ...entry, folders: entry.folders.map((item) => {
          if (item.id === target) return { ...item, requests: item.requests.filter(({ id }) => id !== request.id) };
          return item.id === source.id ? { ...item, requests: [...item.requests.slice(0, index), moving, ...item.requests.slice(index)] } : item;
        }) };
      });
      patchTab(request.id, { folder: source.id });
      selectFolder(project.id, source.id);
      reveal(project.id, source.id);
      notify("Request moved back");
    });
  }

  function storeRequest(project: Project, id: string, name: string, copy = false, defaultFolder = crypto.randomUUID()) {
    const state = tabs[id];
    if (!state) return;
    const draft = state.draft;
    const ownerId = project.folders.find((item) => item.id === state.folder || item.requests.some((request) => request.id === id))?.id
      ?? project.folders[0]?.id ?? defaultFolder;
    const storedId = copy ? crypto.randomUUID() : id;
    // Keep credential values in the open editor. Saved fixtures contain the scrubbed form.
    const safe = { ...draft, name, token: "", headers: draft.headers.map((row) => ({
      ...row, value: /authorization|token|password|secret|api[_-]?key|cookie/i.test(row.name) ? "" : row.value,
    })), params: draft.params.map((row) => ({ ...row, value: /token|password|secret|api[_-]?key/i.test(row.name) ? "" : row.value })) };
    const stored = { id: storedId, draft: safe, sample: savedRequests.get(id)?.sample };
    changeProject(project.id, (entry) => ({ ...entry, folders: entry.folders.some((item) => item.id === ownerId)
      ? entry.folders.map((item) => item.id !== ownerId ? item : { ...item, requests: item.requests.some((request) => request.id === storedId)
        ? item.requests.map((request) => request.id === storedId ? stored : request) : [...item.requests, stored] })
      : [...entry.folders, { id: ownerId, name: "General", requests: [stored] }] }));
    reveal(project.id, ownerId);
    if (copy) openTab(storedId, project, stored, ownerId);
    else {
      patchTab(id, { dirty: false, folder: ownerId, draft: { ...draft, name }, checkpoint: { ...draft, name } });
      if (tabNames[id]) setTabNames((items) => {
        const next = { ...items };
        delete next[id];
        return next;
      });
    }
  }

  function saveClosing(names: ReadonlyMap<string, string>) {
    if (!closing) return;
    const target = catalog.find(({ id }) => id === closing.projectId);
    if (!target) { setClosing(null); return; }
    const defaultFolder = crypto.randomUUID();
    for (const [id, name] of names) storeRequest(target, id, name, false, defaultFolder);
    finishClosing(target.id, closing.ids.filter((id) => !editedTestTabs[id]));
    notify(names.size === 1 ? "Request saved to the demo folder" : `${names.size} requests saved to the demo project`);
  }

  function save(copy = false) {
    if (!current || !active || !project) return;
    if (titleNaming) {
      shell.current?.querySelector<HTMLInputElement>('input[aria-label="Rename current request"]')?.focus();
      return;
    }
    const id = active;
    const draft = current.draft;
    function store(name: string) {
      if (!project) return;
      storeRequest(project, id, name, copy);
      notify(copy ? "Request copy saved" : "Request saved to the demo folder");
    }
    if (saved && !copy) store(draft.name);
    else setPrompt({ title: copy ? "Save request as" : "Save request", initial: copy ? `${draft.name} copy` : draft.name, action: "Save request", run: store });
  }

  function createProject() {
    setPrompt({ title: "New project", initial: "", action: "Create project", run: (name) => {
      const id = crypto.randomUUID();
      setCatalog((items) => [...items, { id, workspace: scope.workspace, name, description: "A project for organizing saved API requests.", folders: [] }]);
      navigate("apis", id);
      notify("Demo project created");
    } });
  }

  function startProjectNaming(entry: Project) {
    setProjectNames((items) => items[entry.id] ? items : { ...items, [entry.id]: { initial: entry.name, value: entry.name } });
  }

  function clearProjectName(id: string) {
    setProjectNames((items) => {
      const next = { ...items };
      delete next[id];
      return next;
    });
  }

  function changeProjectName(id: string, value: string) {
    setProjectNames((items) => items[id] ? { ...items, [id]: { ...items[id], value } } : items);
  }

  function finishProjectNaming(entry: Project, location: "explorer" | "projects", restoreFocus: boolean, name?: string) {
    clearProjectName(entry.id);
    if (restoreFocus) {
      if (location === "explorer") focusControl(`dp-resource-${entry.id}`, "dp-new-explorer-folder");
      else focusControl(`dp-project-open-${entry.id}`, "dp-create-project");
    }
    if (name === undefined || name === entry.name) return;
    changeProject(entry.id, (item) => ({ ...item, name }));
    notify("Project renamed");
  }

  function duplicateProject(entry: Project) {
    const copy = { ...entry, id: crypto.randomUUID(), name: `${entry.name} copy`, folders: entry.folders.map((item) => ({
      ...item, id: crypto.randomUUID(), requests: item.requests.map((request) => ({ ...request, id: crypto.randomUUID() })),
    })) };
    setCatalog((items) => [...items, copy]);
    notify("Project duplicated");
  }

  function deleteProject(entry: Project) {
    setPrompt({ title: "Delete demo project?", description: `${entry.name}, its folders and its open drafts will be removed.`, action: "Delete project", danger: true, run: () => {
      removeTabs(entry.id, tabGroups[entry.id]?.ids ?? []);
      clearExplorerName(entry.id);
      clearProjectName(entry.id);
      setCatalog((items) => items.filter(({ id }) => id !== entry.id));
      if (scope.project === entry.id) navigate("projects", projects.find(({ id }) => id !== entry.id)?.id ?? "");
      notify("Project deleted");
    } });
  }

  const requestOptions = current ? [
    ...(!titleNaming ? [{ label: "Rename request", shortcut: "F2", run: () => { if (active) startTitleNaming(active); } },
      { label: "Save as", run: () => save(true) }] : []),
    { label: "Request timeout", run: () => setPrompt({ title: "Request timeout", description: "Enter a timeout in milliseconds for this draft.", fieldLabel: "Timeout (ms)", initial: current.draft.timeout, action: "Apply timeout",
      validate: (timeout) => /^\d+$/.test(timeout) && within(Number(timeout), 1, 60000) ? undefined : "Enter a timeout from 1 to 60,000 ms.",
      run: (timeout) => { update({ timeout }); notify("Draft timeout updated"); } }) },
    ...(!runningChains[scope.project] ? [{ label: "Add to chain", run: () => {
      const step = chainStep(crypto.randomUUID(), current.draft, saved);
      setChain(scope.project, (items) => [...items, step]);
      notify("Request added to the demo chain", "success", () => setChain(scope.project, (items) => items.filter(({ id }) => id !== step.id)));
    } }] : []),
    ...(!current.busy ? [{ label: "Simulate success", separator: true, run: () => send("success") },
    { label: "Simulate HTTP 422", run: () => send("rejected") },
    { label: "Simulate timeout", run: () => send("timeout") }] : []),
  ] : [];

  const themeOptions = [
    { value: "system", label: "System", content: <span className="dp-theme-label"><Sun size={14} /> <span>System</span></span> },
    { value: "light", label: "Light", content: <span className="dp-theme-label"><Sun size={14} /> <span>Light</span></span> },
    { value: "dark", label: "Dark", content: <span className="dp-theme-label"><Moon size={14} /> <span>Dark</span></span> },
  ] as const;

  return <div className="dp-shell" ref={shell} onKeyDown={(event) => {
    if (event.key === "Escape" && drawerOpen && !event.defaultPrevented && !prompt && !closing && !move && !preview) {
      setDrawerOpen(false);
      focusControl("dp-show-explorer");
    }
    if (!(event.ctrlKey || event.metaKey) || prompt || closing || preview || move ||
      event.target instanceof Element && event.target.closest(".dp-inline-name")) return;
    if (event.key.toLowerCase() === "k" && editor) {
      event.preventDefault(); showExplorer();
      requestAnimationFrame(() => shell.current?.querySelector<HTMLInputElement>('input[aria-label="Find requests"]')?.focus());
    }
    if (editor && current && event.key.toLowerCase() === "s") { event.preventDefault(); save(); }
    if (editor && current && event.key === "Enter" && !event.nativeEvent.isComposing &&
      !(event.target instanceof Element && event.target.closest(".cm-editor, textarea, [role='menu'], [role='separator']"))) {
      event.preventDefault(); send();
    }
  }}>
    <header className="dp-header">
      <div className="dp-brand"><span className="dp-brand-mark"><Waypoints size={19} strokeWidth={2.1} /></span><strong>API Testing <span>Studio</span></strong></div>
      <nav className="dp-scope" aria-label="Workspace path" data-request-path={showRequestPath}>
        <ChevronRight size={13} aria-hidden="true" />
        <Dropdown label="Workspace" value={scope.workspace} options={workspaceChoices} className="dp-scope-choice"
          onChange={(workspace) => navigate("projects", catalog.find((item) => item.workspace === workspace)?.id ?? "", workspace)} />
        <ChevronRight size={13} aria-hidden="true" />
        <Dropdown label="Project" value={project?.id ?? ""} options={[{ value: "", label: "Choose project" }, ...projects.map(({ id, name }) => ({ value: id, label: name }))]}
          className="dp-scope-choice dp-project-choice" onChange={(id) => id ? openProject(id) : navigate("projects", "")} />
        {showRequestPath && project && <>
          <ChevronRight size={13} aria-hidden="true" />
          {project.folders.length ? <Dropdown label="Folder" value={pathFolder?.id ?? ""} className="dp-scope-choice dp-folder-choice"
            options={pathFolder ? project.folders.map(({ id, name }) => ({ value: id, label: name }))
              : [{ value: "", label: "Unsaved requests" }, ...project.folders.map(({ id, name }) => ({ value: id, label: name }))]}
            onChange={openBreadcrumbFolder} /> : <span className="dp-scope-label">Unsaved requests</span>}
          {pathRequests.length > 0 && <>
            <ChevronRight size={13} aria-hidden="true" />
            <Dropdown label="Request" value={active ?? ""} options={pathRequests} className="dp-scope-choice dp-request-choice"
              onChange={(id) => openTab(id, project, undefined, pathFolder?.id)} />
          </>}
        </>}
      </nav>
      <div className="dp-header-actions">
        <span className="dp-preview-chip dp-header-preview"><span className="dp-dot" />Design preview</span>
        <Button variant="quiet" title="New project" aria-label="Create project" className="dp-header-create" onClick={createProject}><Plus size={16} /></Button>
        <Dropdown label="Theme" value={theme} options={themeOptions} onChange={chooseTheme} className="dp-theme" />
        <ActionMenu label={`${profile} account menu`} className="dp-account-menu" triggerText={profile.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()} actions={[
          { label: "Account settings", run: () => navigate("account") }, { label: "Workspace settings", run: () => navigate("workspace") },
        ]} />
      </div>
    </header>
    <div className="dp-workbench" style={{ "--dp-explorer-width": `${explorerWidth}px` } as CSSProperties} data-explorer={editor ? drawerOpen ? "open" : explorerMode : "closed"}>
      <nav className="dp-rail" aria-label="Studio navigation">
        {navigation.map(({ id, label, icon: Icon, ...entry }) => {
          const selected = scope.view === id || id === "workspace" && management || id === "testing" && scope.view === "regression";
          return <Button key={id} variant="quiet" className="dp-rail-item" title={label} aria-label={label} aria-current={selected ? "page" : undefined}
            onClick={() => navigate(id)}><Icon size={18} strokeWidth={1.75} /><span>{"short" in entry ? entry.short : label}</span></Button>;
        })}
        <Button variant="quiet" className="dp-rail-item dp-help" title="Preview help" aria-label="Preview help" onClick={() => setPreview("About this preview")}><CircleHelp size={17} /></Button>
      </nav>
      {editor && <>
        <div className="dp-explorer-wrap">
          <Explorer project={project} active={active} selectedFolder={selectedFolder?.id} search={search} setSearch={setSearch} collapsed={collapsed}
            toggle={(id) => { if (search.trim()) setSearch(""); setCollapsed((items) => {
              const next = new Set(items);
              if (next.has(id)) next.delete(id); else next.add(id);
              return next;
            }); if (project && id !== project.id) selectFolder(project.id, id); }}
            clickRequest={(id) => openTab(id)} startNaming={startExplorerNaming} naming={explorerNaming}
            nameInput={{ value: explorerName?.value ?? "", change: (value) => {
              if (explorerName) setExplorerNames((items) => ({ ...items, [scope.project]: { ...explorerName, value } }));
            } }} commit={commitExplorerName} cancel={closeExplorerNaming}
            explorerActions={[
              ...(project?.folders.length ? [
                { label: "Expand all folders", run: () => { setSearch(""); reveal(project.id, ...project.folders.map(({ id }) => id)); } },
                { label: "Collapse all folders", run: () => { setSearch(""); setCollapsed((items) => new Set([...items, ...project.folders.map(({ id }) => id)])); } },
              ] : []),
              { label: "Hide explorer", run: () => { hideExplorer(); focusControl("dp-show-explorer"); } },
            ]}
            projectName={project && projectNames[project.id] ? {
              input: { value: projectNames[project.id].value, change: (value) => changeProjectName(project.id, value) },
              cancel: (restoreFocus) => finishProjectNaming(project, "explorer", restoreFocus),
              commit: (name) => finishProjectNaming(project, "explorer", true, name),
            } : null}
            renameProject={() => { if (project) startProjectNaming(project); }}
            projectActions={[
              { label: "New folder", run: () => startExplorerNaming({ kind: "new-folder" }) },
              { label: "Rename project", shortcut: "F2", run: () => { if (project) startProjectNaming(project); } },
              { label: "All projects", separator: true, run: () => navigate("projects") },
            ]}
            folderActions={(entry) => [
              { label: "New request", run: () => startExplorerNaming({ kind: "new-request", folderId: entry.id }) },
              { label: "Rename folder", shortcut: "F2", run: () => startExplorerNaming({ kind: "rename-folder", id: entry.id }) },
              { label: "Delete folder", shortcut: "Delete", danger: true, run: () => setPrompt({ title: "Delete folder?", description: `Remove ${entry.name} and its requests from the demo project.`, action: "Delete folder", danger: true, run: () => {
                if (!project) return;
                changeProject(project.id, (item) => ({ ...item, folders: item.folders.filter(({ id }) => id !== entry.id) }));
                const owned = project.folders.find(({ id }) => id === entry.id)?.requests ?? [];
                if (explorerNaming && ("id" in explorerNaming && (explorerNaming.id === entry.id || owned.some(({ id }) => id === explorerNaming.id)) ||
                  explorerNaming.kind === "new-request" && explorerNaming.folderId === entry.id)) clearExplorerName(project.id);
                removeTabs(project.id, [...owned.map(({ id }) => id), ...group.ids.filter((id) => tabs[id]?.folder === entry.id)]);
                notify("Folder deleted");
              } }) },
            ]}
            requestActions={(request, owner) => owner ? [
              { label: "Open", run: () => openTab(request.id) },
              { label: "Rename", shortcut: "F2", separator: true, run: () => startExplorerNaming({ kind: "rename-request", id: request.id }) },
              { label: "Duplicate", run: () => {
                if (!project) return;
                const copy = { ...request, id: crypto.randomUUID(), draft: { ...request.draft, name: `${request.draft.name} copy` } };
                changeFolder(project.id, owner.id, (entry) => ({ ...entry, requests: [...entry.requests, copy] }));
                openTab(copy.id, project, copy, owner.id);
                notify("Request duplicated");
              } }, ...(project && project.folders.length > 1 ? [{ label: "Move to folder…", run: () => setMove({ request, folder: owner }) }] : []),
              { label: "Delete", shortcut: "Delete", danger: true, run: () => setPrompt({ title: "Delete request?", description: `Remove ${request.draft.name} from this demo folder.`, action: "Delete request", danger: true, run: () => {
                if (!project) return;
                changeFolder(project.id, owner.id, (entry) => ({ ...entry, requests: entry.requests.filter(({ id }) => id !== request.id) }));
                if (explorerNaming?.kind === "rename-request" && explorerNaming.id === request.id) clearExplorerName(project.id);
                removeTabs(project.id, [request.id]);
                notify("Request deleted");
              } }) },
            ] : []} />
          <Divider axis="x" label="Resize explorer" value={explorerWidth} min={238} max={350} onChange={setExplorerWidth} reset={() => setExplorerWidth(256)} />
        </div>
        <button type="button" className="dp-drawer-backdrop" aria-label="Dismiss explorer" onClick={() => { setDrawerOpen(false); focusControl("dp-show-explorer"); }} />
      </>}
      <main className="dp-main">
        <div className="dp-editor" hidden={!editor}>
          <div className="dp-editor-top">
            <Button variant="quiet" id="dp-show-explorer" className="dp-show-explorer" title="Show explorer" aria-label="Show explorer" onClick={() => {
              showExplorer();
              requestAnimationFrame(() => shell.current?.querySelector<HTMLInputElement>('input[aria-label="Find requests"]')?.focus());
            }}><PanelLeftOpen size={16} /></Button>
            {project && <EditorTabs tabs={group.ids.flatMap((id) => tabs[id] ? [{ id, draft: tabs[id].draft, dirty: tabIsDirty(id) }] : [])}
              active={active} open={(id) => openTab(id)} rename={(id) => startTitleNaming(id, true)} close={(id) => requestClose([id])} closeMany={requestClose} create={() => newRequest()} />}
          </div>
          {active && current ? <div className="dp-active-editor" role="tabpanel" id="dp-active-request" aria-labelledby={`dp-request-tab-${active}`}>
            <RequestToolbar draft={current.draft} update={update} environment={environment} environments={presets} setEnvironment={(id) => setEnvironment(scope.project, id)}
              dirty={current.dirty || Boolean(titleNaming && titleNaming.initial !== titleNaming.value)} busy={Boolean(current.busy)} validation={current.validation} submit={() => send()} cancel={cancelSend} save={() => save()} options={requestOptions}
              rename={() => startTitleNaming(active)} naming={titleNaming ? { value: titleNaming.value, change: (value) => {
                setTabNames((items) => ({ ...items, [active]: { ...titleNaming, value } }));
              } } : null} commitName={(name) => { renameRequest(active, name); closeTitleNaming(true); }} cancelName={closeTitleNaming} />
            <EditorNav view={scope.view} setView={navigate} />
            {current.reply.kind !== "empty" && (current.hasSent || staleResponse) && (scope.view !== "apis" || layout === "request-max" || layout === "response-collapsed") && <div className={`dp-result-notice${staleResponse ? " text-warning" : ""}`}>
              <span role="status">{current.reply.kind === "error" ? "Simulated request failed." : staleResponse ? "The previous response may be outdated." : "Simulated response ready."}</span>
              <Button variant="quiet" onClick={inspectResponse}>View response <ArrowRight size={13} /></Button>
            </div>}
            <div className="dp-tool-host" hidden={scope.view !== "apis"}><Panels key={active} draft={current.draft} update={update} config={current.config}
              setConfig={(config) => patchTab(active, { config })} reply={current.reply} response={current.response} setResponse={(response) => patchTab(active, { response })}
              send={() => send()} openUtility={setUtility} split={split} setSplit={setSplit} layout={layout} setLayout={setLayout}
              stale={staleResponse} busy={Boolean(current.busy)} bodyError={current.validation === "body"}
              pretty={current.pretty} togglePretty={() => patchTab(active, { pretty: !current.pretty })} /></div>
          </div> : <Blank title={project ? "No request open" : "Project unavailable"}
            action={<Button variant="primary" onClick={project ? () => newRequest() : () => navigate("projects")} >{project ? "New request" : "Browse projects"} <ArrowRight size={14} /></Button>}>
            {project ? "Open a saved request from the explorer or start a new draft." : "Choose a project from the current workspace to open the API client."}
          </Blank>}
          {Object.values(tabGroups).flatMap(({ ids }) => ids).map((id) => tabs[id] && <div className="dp-tool-host" key={`${id}-tests`} hidden={id !== active || scope.view !== "testing"}>
            <TestingView draft={tabs[id].draft} saved={savedRequests.get(id)} reply={tabs[id].reply} revision={tabs[id].revision}
              staleResponse={tabs[id].replyRevision !== tabs[id].revision} markEdited={(edited) => setEditedTestTabs((items) => items[id] === edited ? items : { ...items, [id]: edited })} />
          </div>)}
          {Object.values(tabGroups).flatMap(({ ids }) => ids).map((id) => tabs[id] && <div className="dp-tool-host" key={`${id}-regression`} hidden={id !== active || scope.view !== "regression"}>
            <RegressionView reply={tabs[id].reply} staleResponse={tabs[id].replyRevision !== tabs[id].revision} notify={notify} />
          </div>)}
          {utility && active && <UtilityPanel tab={utility} select={setUtility} close={() => {
            setUtility(null);
            shell.current?.querySelector<HTMLElement>('button[aria-label="Response tools"]')?.focus({ preventScroll: true });
          }}
            environment={presets.find(({ value }) => value === environment)} showTests={() => navigate("testing")} />}
        </div>
        {scope.view === "projects" && <ProjectsView projects={projects} open={openProject} create={createProject} edit={startProjectNaming}
          editNames={projectNames} changeName={changeProjectName}
          finishName={(entry, restoreFocus, name) => finishProjectNaming(entry, "projects", restoreFocus, name)}
          duplicate={duplicateProject} remove={deleteProject} />}
        {catalog.map((entry) => <div className="dp-page-host" key={`env-${entry.id}`} hidden={scope.view !== "environments" || entry.id !== project?.id}>
          <EnvironmentsView active={selectedEnvironments[entry.id] ?? "staging"} items={environmentPresets[entry.id] ?? environments} setItems={(items) => setPresets(entry.id, items)}
            choose={(id) => setEnvironment(entry.id, id)} project={entry.name} notify={notify} prompt={setPrompt} browse={() => navigate("projects")} />
        </div>)}
        {scope.view === "environments" && !project && <Blank title="Choose a project" action={<Button onClick={() => navigate("projects")}>Browse projects</Button>}>Select a project to manage its variable presets.</Blank>}
        {workspaceChoices.map((entry) => <div className="dp-page-host" hidden={!management || entry.value !== scope.workspace} key={`settings-${entry.value}`}>
          <SettingsView view={scope.view} visible={management && entry.value === scope.workspace} navigate={navigate} workspaceName={entry.label}
            rename={(label) => setWorkspaceChoices((items) => items.map((item) => item.value === entry.value ? { ...item, label } : item))} notify={notify} prompt={setPrompt}
            profile={profile} setProfile={setProfile} activity={activity[entry.value] ?? []} record={record} />
        </div>)}
        {catalog.map((entry) => <div className="dp-page-host" key={`flow-${entry.id}`} hidden={scope.view !== "workflows" || entry.id !== project?.id}>
          <WorkflowView steps={chains[entry.id] ?? EMPTY_CHAIN} setSteps={(update) => setChain(entry.id, update)} project={entry}
            changed={Boolean(chains[entry.id] && chains[entry.id] !== starterChain)} notify={notify}
            setRunning={(running) => setRunningChains((items) => ({ ...items, [entry.id]: running }))} />
        </div>)}
        {scope.view === "workflows" && !project && <Blank title="Choose a project" action={<Button onClick={() => navigate("projects")}>Browse projects</Button>}>Select a project to configure a workflow.</Blank>}
        <div className="dp-page-host" hidden={scope.view !== "import"}><ImportView projects={projects} activeProject={project?.id} importInto={importOperations} openRequest={openImportedRequest} /></div>
      </main>
    </div>
    <footer className="dp-footer"><span><ShieldCheck size={13} /> Demo data · Simulated execution</span>
      <div>{unsavedRequests > 0 && <span>{unsavedRequests} unsaved {unsavedRequests === 1 ? "tab" : "tabs"}</span>}<span className="dp-footer-scope">{editor ? presets.find(({ value }) => value === environment)?.label : workspaceName}</span><span><GitBranch size={12} />{titles[scope.view]}</span></div>
    </footer>
    {prompt && <PromptDialog prompt={prompt} close={() => setPrompt(null)} />}
    {closing && <CloseTabsDialog tabs={closing.ids.filter(tabIsDirty).map((id) => ({
      id, title: tabs[id].draft.name, name: tabNames[id]?.value ?? (savedRequests.has(id) ? undefined : tabs[id].draft.name),
      requestEdited: requestIsDirty(id), testsEdited: Boolean(editedTestTabs[id]),
    }))} close={() => setClosing(null)} discard={() => finishClosing(closing.projectId, closing.ids)} save={saveClosing} />}
    {move && project && <MoveRequestDialog name={move.request.draft.name} folders={project.folders.filter(({ id }) => id !== move.folder.id)} move={moveRequest} close={() => setMove(null)} />}
    {preview && <Dialog title={preview} close={() => setPreview("")}
      description="A development-only workspace with fixture data. In the API client, use Ctrl K to find requests, Ctrl Enter to send and Ctrl S to save a draft. Demo changes are kept for the current page session.">
      <div className="dp-dialog-actions"><Button onClick={() => setPreview("")}>Done</Button></div>
    </Dialog>}
    {toast && <Toast {...toast} dismiss={dismissToast} pause={(source) => pauseToast(source, true)} resume={(source) => pauseToast(source, false)} />}
  </div>;
}
