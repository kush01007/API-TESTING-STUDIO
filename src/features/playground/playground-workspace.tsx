/** Purpose: Lays out the persistent API tools, theme selector, and status bar. */

import { Braces, Cable, ChevronRight, FileUp, FolderKanban, GitBranch, Layers, Menu, Settings2, ShieldCheck, X } from "lucide-react";
import { useRef, useState, type ReactNode, type WheelEvent } from "react";
import { Button, Notice, Tabs, TabPanel } from "./workspace-controls";
import { AccountMenu } from "@/features/account/account-menu";
import type { AccountIdentity } from "@/lib/auth";
import { ThemePicker } from "./theme-picker";
import type { WorkspaceSection } from "@/features/workspace/workspace-location";

const apiTabs = [["request", "Request"], ["tests", "Tests"], ["regression", "Regression"]] as const;
const navigation = [
  { group: "Workspace", items: [
    { id: "projects", label: "Projects", icon: FolderKanban },
    { id: "request", label: "API Client", icon: Cable },
    { id: "settings", label: "Workspace Settings", icon: Settings2 },
  ] },
  { group: "Tools", items: [
    { id: "environments", label: "Environments", icon: Layers },
    { id: "chains", label: "Chained Testing", icon: GitBranch },
    { id: "openapi", label: "OpenAPI Import", icon: FileUp },
  ] },
] as const;

function preserveNumericValue(event: WheelEvent<HTMLElement>) {
  const input = event.target;
  // Blurring prevents a native wheel increment while allowing the page to scroll.
  if (input instanceof HTMLInputElement && input.type === "number" && document.activeElement === input) input.blur();
}

export function SplitPanels({ request, response }: { request: ReactNode; response: ReactNode }) {
  const [split, setSplit] = useState(50);
  const root = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const change = (value: number) => setSplit(Math.min(68, Math.max(32, Math.round(value))));
  return <div ref={root} className="grid min-h-0 min-w-0 gap-3 lg:h-full lg:grid-rows-[minmax(0,1fr)] lg:gap-0" style={{ "--request-width": `${split}%` } as React.CSSProperties}
    data-split-panels>
    <div id="api-request-pane" className="min-h-0 min-w-0">{request}</div>
    <div className="studio-panel-resize group hidden cursor-col-resize touch-none items-stretch justify-center rounded lg:flex" tabIndex={0}
      role="separator" aria-label="Resize request and response panels" aria-controls="api-request-pane"
      aria-orientation="vertical" aria-valuemin={32} aria-valuemax={68} aria-valuenow={split}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!dragging.current || !root.current) return;
        const box = root.current.getBoundingClientRect();
        change((event.clientX - box.left) / box.width * 100);
      }}
      onLostPointerCapture={() => { dragging.current = false; }}
      onKeyDown={(event) => {
        switch (event.key) {
          case "ArrowLeft": change(split - 2); break;
          case "ArrowRight": change(split + 2); break;
          case "Home": change(32); break;
          case "End": change(68); break;
          default: return;
        }
        event.preventDefault();
      }}>
      <span className="w-px bg-transparent group-hover:bg-control group-focus-visible:bg-focus forced-colors:group-focus-visible:bg-[Highlight]" />
    </div>
    <div className="min-h-0 min-w-0">{response}</div>
  </div>;
}

export function PlaygroundWorkspace({ section, onNavigate, panels, toolbar, sandboxOrigin, latest, library, requestActions, user, development, workspaceSwitcher, readOnly, team, projectName, collectionName, requestName, workspaceName, notice }: {
  section: WorkspaceSection; onNavigate: (section: WorkspaceSection) => void;
  panels: Record<WorkspaceSection, ReactNode>; toolbar: ReactNode; sandboxOrigin: string; latest: ReactNode;
  library: ReactNode; requestActions: ReactNode; user: AccountIdentity; development: boolean;
  workspaceSwitcher: ReactNode; readOnly: boolean; team: boolean; notice: ReactNode;
  projectName?: string; collectionName?: string; requestName?: string; workspaceName?: string;
}) {
  const [openSidebarAt, setOpenSidebarAt] = useState<string | null>(null);
  const navigationContext = JSON.stringify([section, projectName, requestName]);
  const sidebarOpen = openSidebarAt === navigationContext;
  const root = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLElement>(null);
  const outsideApi = section !== "request" && section !== "tests" && section !== "regression";
  const active = outsideApi ? section : "request";
  const title = navigation.flatMap(({ items }) => [...items]).find((item) => item.id === active)?.label;
  function navigate(target: WorkspaceSection) {
    onNavigate(target);
    if (sidebarOpen) {
      setOpenSidebarAt(null);
      content.current?.focus({ preventScroll: true });
    }
  }
  return <div ref={root} className="flex min-h-dvh min-w-0 flex-col bg-background lg:h-dvh lg:min-h-[36rem]" onWheelCapture={preserveNumericValue}>
    <a href="#studio-content" className="sr-only focus:not-sr-only focus:absolute focus:top-1 focus:left-1 focus:z-50 focus:rounded-md focus:bg-raised focus:p-2">Skip to workspace</a>
    <header className="sticky top-0 z-20 flex min-h-12 min-w-0 shrink-0 items-center gap-3 border-b border-line bg-panel px-3 md:px-4">
      <Button id="workspace-nav-toggle" variant="quiet" className="shrink-0 px-1.5 md:hidden"
        aria-label={sidebarOpen ? "Close navigation" : "Open navigation"} aria-expanded={sidebarOpen} aria-controls="workspace-navigation"
        onClick={() => setOpenSidebarAt(sidebarOpen ? null : navigationContext)}>{sidebarOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}</Button>
      <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-active text-accent-ink"><Braces size={17} strokeWidth={2} aria-hidden="true" /></span>
        <span className="truncate font-semibold">API Testing Studio</span>
      </div>
      <div className="hidden min-w-0 items-center gap-2 text-xs text-secondary sm:flex">
        {[workspaceName, title].filter(Boolean).map((part, index) => <span key={index} className="flex min-w-0 items-center gap-2">
          <ChevronRight size={13} className="shrink-0" aria-hidden="true" /><span className="truncate">{part}</span>
        </span>)}
      </div>
      <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-3">
        <ThemePicker />
        <AccountMenu user={user} />
      </div>
    </header>
    {!development && <p className="border-b border-line bg-panel px-4 py-2 text-xs text-secondary">Sandbox tools are available in local development.</p>}
    <div className="grid min-h-0 min-w-0 flex-1 md:grid-cols-[15rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <aside id="workspace-navigation" className={`${sidebarOpen ? "block max-h-[55dvh] overflow-y-auto" : "hidden"} min-w-0 border-b border-line bg-sidebar px-3 py-3 md:block md:max-h-none md:border-r md:border-b-0 lg:overflow-y-auto`}
        onKeyDown={(event) => {
          if (event.key === "Escape" && sidebarOpen && !event.defaultPrevented) {
            setOpenSidebarAt(null);
            root.current?.querySelector<HTMLButtonElement>("#workspace-nav-toggle")?.focus();
          }
        }}>
        {workspaceSwitcher}
        <nav aria-label="Workspace tools" className="grid gap-3">
          {navigation.map(({ group, items }) => <div key={group} className="grid gap-0.5">
            <p className="px-2 pb-1 text-xs font-semibold text-secondary">{group}</p>
            {items.filter(({ id }) => id !== "settings" || team).map(({ id, label, icon: Icon }) => <button key={id} type="button"
              aria-current={active === id ? "page" : undefined} aria-controls={`workspace-${id}`} onClick={() => navigate(id)} className="studio-nav-item">
              <Icon size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0" /> {label}
            </button>)}
          </div>)}
        </nav>
        {library}
      </aside>
      <main id="studio-content" ref={content} tabIndex={-1} className="min-h-0 min-w-0 px-3 py-4 focus:outline-none sm:px-5 lg:flex lg:flex-col">
        {notice && <div className="mb-3">{notice}</div>}
        {readOnly && section !== "settings" && <div className="mb-3"><Notice>Viewer access. Switch to your personal workspace to run tests or save requests.</Notice></div>}
        <div id="workspace-request" hidden={outsideApi} className="mx-auto w-full min-w-0 max-w-[96rem] lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
          <div className="mb-3 flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              {projectName && <nav aria-label="Request location" className="flex flex-wrap items-center gap-1.5 text-xs text-secondary">
                <button type="button" className="cursor-pointer rounded-sm text-left wrap-anywhere hover:text-foreground hover:underline" onClick={() => navigate("projects")}>{projectName}</button>
                {collectionName && <><ChevronRight size={12} aria-hidden="true" /><span className="wrap-anywhere">{collectionName}</span></>}
              </nav>}
              <h1 className="studio-page-title wrap-anywhere">{requestName ?? "Untitled request"}</h1>
            </div>
            {requestActions}
          </div>
          <div className="min-w-0 shrink-0 bg-background pb-2">
            {toolbar}
            <Tabs label="API client tabs" group="api" value={outsideApi ? "request" : section} items={apiTabs} onChange={onNavigate} />
          </div>
          {apiTabs.map(([id]) => <TabPanel key={id} group="api" id={id} active={section === id}
            className={`lg:min-h-0 lg:flex-1 ${id === "request" ? "" : "lg:overflow-auto lg:overscroll-contain"}`}>{panels[id]}</TabPanel>)}
        </div>
        {(["projects", "openapi", "chains", "settings", "environments"] as const).map((id) => <div id={`workspace-${id}`} key={id} hidden={section !== id}
          className={`mx-auto w-full min-w-0 max-w-[96rem] lg:min-h-0 lg:flex-1 ${id !== "chains" ? "lg:overflow-auto" : ""}`}>
          {panels[id]}
        </div>)}
      </main>
    </div>
    <footer className="flex min-h-7 min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-4 border-t border-line bg-sidebar px-3 py-1 text-xs text-secondary md:px-4">
      <span className="flex min-w-0 items-center gap-1.5"><ShieldCheck size={13} aria-hidden="true" className="shrink-0" />
        Sandbox only <code className="min-w-0 truncate">{sandboxOrigin}</code></span>
      <span aria-live="polite" className="min-w-0">{latest}</span>
    </footer>
  </div>;
}
