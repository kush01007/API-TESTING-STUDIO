/** Purpose: Lays out the persistent API tools, theme selector, and status bar. */

import { Braces, Cable, ChevronRight, FileUp, GitBranch, Monitor, Moon, ShieldCheck, Sun } from "lucide-react";
import { useRef, useState, useSyncExternalStore, type ReactNode, type WheelEvent } from "react";
import { Dropdown, Tabs, TabPanel } from "./workspace-controls";
import { chooseTheme, currentTheme, subscribeToTheme, type ThemePreference } from "./workspace-theme";

const apiTabs = [["request", "Request"], ["tests", "Tests"], ["regression", "Regression"]] as const;
const tools = [
  { id: "request", label: "API Workspace", icon: Cable },
  { id: "openapi", label: "OpenAPI Import", icon: FileUp },
  { id: "chains", label: "Chained Testing", icon: GitBranch },
] as const;

export type WorkspaceSection = (typeof apiTabs)[number][0] | (typeof tools)[number]["id"];

const themeOptions = [
  { value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" },
] as const;
const getServerTheme = (): ThemePreference => "system";

function ThemePicker() {
  const theme = useSyncExternalStore(subscribeToTheme, currentTheme, getServerTheme);
  const Icon = theme === "system" ? Monitor : theme === "light" ? Sun : Moon;
  return <Dropdown<ThemePreference> label="Theme" value={theme} options={themeOptions} onChange={chooseTheme}
    prefix={<Icon aria-hidden="true" size={15} className="text-secondary" />} className="w-28 shrink-0" />;
}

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

export function PlaygroundWorkspace({ section, onNavigate, panels, toolbar, sandboxOrigin, latest, library, requestActions }: {
  section: WorkspaceSection; onNavigate: (section: WorkspaceSection) => void;
  panels: Record<WorkspaceSection, ReactNode>; toolbar: ReactNode; sandboxOrigin: string; latest: ReactNode;
  library: ReactNode; requestActions: ReactNode;
}) {
  const outsideApi = section === "openapi" || section === "chains";
  const active = outsideApi ? section : "request";
  const title = tools.find((tool) => tool.id === active)?.label;
  return <div className="flex min-h-dvh min-w-0 flex-col bg-background lg:h-dvh lg:min-h-[36rem]" onWheelCapture={preserveNumericValue}>
    <header className="sticky top-0 z-20 flex min-h-12 min-w-0 shrink-0 items-center gap-3 border-b border-line bg-panel px-3 md:px-4">
      <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-active text-accent-ink"><Braces size={17} strokeWidth={2} aria-hidden="true" /></span>
        <span className="truncate font-semibold">API Testing Studio</span>
      </div>
      <div className="hidden min-w-0 items-center gap-2 text-secondary sm:flex"><ChevronRight size={14} aria-hidden="true" /><span className="truncate">{title}</span></div>
      <div className="ml-auto flex min-w-0 items-center gap-3">
        <span className="hidden min-w-0 items-center gap-1.5 text-xs text-secondary lg:flex" title="Allowed execution target">
          <ShieldCheck size={14} aria-hidden="true" className="shrink-0 text-accent-ink" />
          <code className="truncate">{new URL(sandboxOrigin).host}</code>
        </span>
        <ThemePicker />
      </div>
    </header>
    <div className="grid min-h-0 min-w-0 flex-1 md:grid-cols-[14rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <aside className="min-w-0 border-b border-line bg-sidebar px-2 py-2 md:border-r md:border-b-0 md:px-3 md:py-3 lg:overflow-y-auto">
        <nav aria-label="Workspaces" className="flex flex-wrap gap-1 md:grid">
          {tools.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={active === id ? "page" : undefined}
            aria-controls={`workspace-${id}`} onClick={() => onNavigate(id)}
            className={`flex min-h-8 min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 text-left font-medium ${active === id ? "bg-active font-semibold text-accent-ink" : "text-secondary hover:bg-hover hover:text-foreground"}`}>
            <Icon size={16} strokeWidth={1.7} aria-hidden="true" className="shrink-0" /> {label}
          </button>)}
        </nav>
        {library}
      </aside>
      <main className="min-h-0 min-w-0 px-3 py-4 sm:px-5">
        <div id="workspace-request" hidden={outsideApi} className="mx-auto min-w-0 max-w-[96rem] lg:flex lg:h-full lg:min-h-0 lg:flex-col">
          <div className="mb-3 flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2">
            <h1 className="text-lg font-semibold tracking-tight">API Workspace</h1>
            {requestActions}
          </div>
          <div className="sticky top-12 z-10 min-w-0 shrink-0 bg-background pb-2 lg:static">
            {toolbar}
            <Tabs label="API workspace tabs" group="api" value={outsideApi ? "request" : section} items={apiTabs} onChange={onNavigate} />
          </div>
          {apiTabs.map(([id]) => <TabPanel key={id} group="api" id={id} active={section === id}
            className={`lg:min-h-0 lg:flex-1 ${id === "request" ? "" : "lg:overflow-auto lg:overscroll-contain"}`}>{panels[id]}</TabPanel>)}
        </div>
        {(["openapi", "chains"] as const).map((id) => <div id={`workspace-${id}`} key={id} hidden={section !== id}
          className={`mx-auto min-w-0 max-w-[96rem] lg:h-full lg:min-h-0 ${id === "openapi" ? "lg:overflow-auto" : ""}`}>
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
