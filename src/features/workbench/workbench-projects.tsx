/** Purpose: Presents searchable, authenticated workspace projects in the approved workbench layout. */

import { useEffect, useState } from "react";
import { ArrowRight, Folder, FolderKanban, Grid2X2, List, Plus } from "lucide-react";
import { Button, Dropdown, LoadingState, Notice } from "@/features/playground/workspace-controls";
import type { ProjectCatalog } from "@/features/workspace/project-catalog";
import type { ProjectOverview, WorkspaceSummary } from "@/features/workspace/team-data";
import { teamRequest } from "@/features/workspace/team-client";
import type { ProjectSummary } from "@/features/workspace/workspace-data";
import { useLayoutPreference } from "./layout";
import { ActionMenu } from "./action-menu";
import { Blank, InlineName, SearchField, SearchMatch, type NameEditor } from "./controls";
import { countExplorerResources } from "./explorer-tree";

export function WorkbenchProjects({ catalog, workspace, canEdit, create, open, createWorkspace, edit, rename, createFolder, remove, renaming,
  accountId, workspaces, switchTo, manage }: {
  accountId: string; workspaces: WorkspaceSummary[]; switchTo: (workspaceId: string, projectId?: string) => void; manage: (invite: boolean) => void;
  catalog: ProjectCatalog; workspace?: WorkspaceSummary; canEdit: boolean; create: () => void; open: (id: string) => void;
  createWorkspace: () => void; edit: (item: ProjectSummary) => void; rename: (item: ProjectSummary) => void;
  createFolder: (item: ProjectSummary) => void; remove: (item: ProjectSummary) => void;
  renaming?: { id: string; editor: NameEditor };
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("recent");
  const [view, setView] = useLayoutPreference("projectView", "list", (value) => value === "list" || value === "grid", "workbench:" + accountId);
  const [overview, setOverview] = useState<ProjectOverview[]>();
  const [error, setError] = useState("");
  const [revision, retry] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const key = "studio.workbench:" + accountId + ".recentProjects";
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const ids = JSON.parse(sessionStorage.getItem(key) ?? "[]");
        if (Array.isArray(ids)) setRecent(ids.filter((id) => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id)).slice(0, 8));
      } catch { /* Session storage is optional. */ }
    });
    return () => cancelAnimationFrame(frame);
  }, [key]);
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<{ projects: ProjectOverview[] }>("teams?overview", "GET", undefined, controller.signal)
      .then(({ projects }) => { if (!controller.signal.aborted) { setOverview(projects); setError(""); } })
      .catch((problem) => { if (!controller.signal.aborted) { setOverview(undefined); setError(problem.message); } });
    return () => controller.abort();
  }, [revision, workspaces, catalog.revision]);
  const search = query.trim().toLowerCase();
  const rank = (id: string) => recent.indexOf(id) + 1 || 99;
  const groups = workspaces.filter((scope) => filter === "all" || (scope.type === "TEAM" ? "team" : "private") === filter)
    .map((scope) => {
      const current = scope.id === workspace?.id;
      const items = current ? catalog.projects : overview?.filter(({ workspaceId }) => workspaceId === scope.id);
      const rows = items?.filter(({ name, description }) => `${name} ${description} ${scope.name}`.toLowerCase().includes(search))
        .sort((a, b) => (sort === "recent" ? rank(a.id) - rank(b.id) : 0) || a.name.localeCompare(b.name));
      return { scope, current, rows };
    }).sort((a, b) => Number(b.current) - Number(a.current));
  const loading = groups.some(({ rows }) => !rows);
  return <section className="dp-page dp-workpage dp-projects-page" aria-labelledby="dp-projects-title">
    <header className="dp-page-heading">
      <div className="dp-page-title"><span className="dp-page-icon"><FolderKanban size={20} aria-hidden="true" /></span>
        <div><h1 id="dp-projects-title">Projects</h1><p>{workspace?.name}</p></div>
      </div>
      <div className="dp-actions dp-project-actions">
        {workspace?.type === "TEAM" && workspace.role === "OWNER" && <Button onClick={() => manage(true)}>Invite members</Button>}
        {workspace && <Button onClick={() => manage(false)}>Workspace settings</Button>}
        <Button onClick={createWorkspace}>Create workspace</Button>
        {canEdit && catalog.projects && <Button id="dp-create-project" variant="primary" onClick={create}><Plus size={15} />New project</Button>}
      </div>
    </header>
    {!workspace && <Blank title="Workspace unavailable">
      Choose a workspace or try reloading your workspace list.
    </Blank>}
    {workspace && <div className="dp-page-tools dp-project-actions">
      {["All", "Private", "Team"].map((label) => <Button key={label} variant="quiet" aria-pressed={filter === label.toLowerCase()}
        onClick={() => setFilter(label.toLowerCase())}>{label}</Button>)}
      <SearchField label="Search projects" value={query} onChange={setQuery} />
      <Dropdown label="Sort projects" value={sort} options={[{ value: "recent", label: "Recent first" }, { value: "name", label: "Name" }]} onChange={setSort} />
      <Button variant="quiet" aria-pressed={view === "list"} aria-label="List view" title="List view" onClick={() => setView("list")}><List size={15} /></Button>
      <Button variant="quiet" aria-pressed={view === "grid"} aria-label="Grid view" title="Grid view" onClick={() => setView("grid")}><Grid2X2 size={15} /></Button>
    </div>}
    {workspace && (error || catalog.error) && <Notice tone="error" action={<Button onClick={() => { catalog.refresh(); retry((n) => n + 1); }}>Retry</Button>}>{error || catalog.error}</Notice>}
    {workspace && loading && !error && !catalog.error && <LoadingState>Loading projects…</LoadingState>}
    {workspace && groups.map(({ scope, current, rows }) => rows && (rows.length || !search && groups.some((group) => group.rows?.length)) ? <section key={scope.id} className="dp-project-group">
      <h2>{scope.name} <small>{scope.type === "TEAM" ? "Team" : "Private"} · {rows.length} {rows.length === 1 ? "project" : "projects"}</small>
        {!current && <Button variant="quiet" onClick={() => switchTo(scope.id)}>Open workspace</Button>}</h2>
      {rows.length ? <ul className="dp-project-list" data-view={view} aria-label={scope.name + " projects"}>
        {rows.map((item) => {
          const metadata = "collections" in item ? countExplorerResources(item.collections, item.requests.length) : undefined;
          const launch = () => current ? open(item.id) : switchTo(scope.id, item.id);
          const editing = current && renaming?.id === item.id ? renaming.editor : undefined;
          const content = <>
            <span className="dp-project-icon"><Folder size={17} aria-hidden="true" /></span>
            {editing ? <div className="dp-project-info"><InlineName label="Rename project" {...editing} finishOnOutside />
              <SearchMatch text={item.description} query={search} truncate /></div>
              : <span className="dp-project-info"><strong><SearchMatch text={item.name} query={search} /></strong>
                <SearchMatch text={item.description} query={search} truncate /></span>}
            <span className="dp-project-stats">{recent.includes(item.id) && <span>Recent</span>}{metadata && <><span>{metadata.folders} folders</span><span>{metadata.requests} requests</span></>}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </>;
          return <li className="dp-project-row" key={item.id} data-editing={Boolean(editing)}>
            {editing ? <div className="dp-project-open">{content}</div> :
              <button type="button" disabled={"pending" in item && item.pending} id={`dp-resource-${item.id}`} className="dp-project-open" aria-label={`Open ${item.name}`} onClick={launch} onKeyDown={(event) => {
                if (!current || !canEdit || !("collections" in item)) return;
                if (event.key === "F2") { event.preventDefault(); rename(item); }
                if (event.key === "Delete") { event.preventDefault(); remove(item); }
              }}>{content}</button>}
            {current && "collections" in item && !item.pending && <ActionMenu label={`Actions for ${item.name}`} actions={[
              { label: "Open project", run: () => open(item.id) },
              ...(canEdit ? [
                { label: "Rename project", shortcut: "F2", separator: true, run: () => rename(item) },
                { label: "Edit project", run: () => edit(item) },
                { label: "New folder", run: () => createFolder(item) },
              ] : []),
              ...(canEdit ? [{ label: "Delete project", shortcut: "Delete", danger: true, run: () => remove(item) }] : []),
            ]} />}
          </li>;
        })}
      </ul> : <p className="text-secondary">No projects yet</p>}
    </section> : null)}
    {workspace && !loading && !error && !catalog.error && groups.every(({ rows }) => !rows?.length) && <Blank title={search || filter !== "all" ? "No matching projects" : "No projects yet"}
      action={search || filter !== "all" ? <Button onClick={() => { setQuery(""); setFilter("all"); }}>Clear filters</Button> : canEdit && <Button onClick={create}>New project</Button>}>
      {search || filter !== "all" ? "Try a different search or workspace type." : canEdit ? "Create a project to organize requests and folders." : "Projects created by workspace editors will appear here."}
    </Blank>}
  </section>;
}
