/** Purpose: Presents searchable, authenticated workspace projects in the approved workbench layout. */

import { useState } from "react";
import { ArrowRight, Folder, FolderKanban, Plus } from "lucide-react";
import { Button, Notice } from "@/features/playground/workspace-controls";
import type { ProjectCatalog } from "@/features/workspace/project-catalog";
import type { WorkspaceSummary } from "@/features/workspace/team-data";
import type { ProjectSummary } from "@/features/workspace/workspace-data";
import { ActionMenu } from "./action-menu";
import { Blank, InlineName, SearchField, SearchMatch, type NameEditor } from "./controls";
import { countExplorerResources } from "./explorer-tree";

export function WorkbenchProjects({ catalog, workspace, canEdit, create, open, createWorkspace, edit, rename, createFolder, remove, renaming }: {
  catalog: ProjectCatalog; workspace?: WorkspaceSummary; canEdit: boolean; create: () => void; open: (id: string) => void;
  createWorkspace: () => void; edit: (item: ProjectSummary) => void; rename: (item: ProjectSummary) => void;
  createFolder: (item: ProjectSummary) => void; remove: (item: ProjectSummary) => void;
  renaming?: { id: string; editor: NameEditor };
}) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const rows = catalog.projects?.filter(({ name, description }) => `${name} ${description}`.toLowerCase().includes(search));
  return <section className="dp-page dp-workpage dp-projects-page" aria-labelledby="dp-projects-title">
    <header className="dp-page-heading">
      <div className="dp-page-title"><span className="dp-page-icon"><FolderKanban size={20} aria-hidden="true" /></span>
        <div><h1 id="dp-projects-title">Projects</h1><p>Browse the APIs, folders and saved requests in this workspace.</p></div>
      </div>
      {canEdit && catalog.projects && <Button id="dp-create-project" variant="primary" onClick={create}><Plus size={15} />New project</Button>}
    </header>
    {!workspace && <Blank title="Workspace unavailable" action={<Button onClick={createWorkspace}>Create team workspace</Button>}>
      Choose a workspace or try reloading your workspace list.
    </Blank>}
    {workspace && catalog.error && <Notice tone="error" action={<Button onClick={catalog.refresh}>Retry projects</Button>}>{catalog.error}</Notice>}
    {workspace && catalog.pending && !catalog.projects && <p role="status">Loading projects…</p>}
    {workspace && rows && <>
      <div className="dp-page-tools"><SearchField label="Search projects" value={query} onChange={setQuery} /><span>{rows.length} {rows.length === 1 ? "project" : "projects"}</span></div>
      {rows.length ? <ul className="dp-project-list" aria-label="Workspace projects">
        {rows.map((item) => {
          const { folders, requests } = countExplorerResources(item.collections, item.requests.length);
          const editing = renaming?.id === item.id ? renaming.editor : undefined;
          const content = <>
            <span className="dp-project-icon"><Folder size={17} aria-hidden="true" /></span>
            {editing ? <div className="dp-project-info"><InlineName label="Rename project" {...editing} finishOnOutside />
              <SearchMatch text={item.description} query={search} truncate /></div>
              : <span className="dp-project-info"><strong><SearchMatch text={item.name} query={search} /></strong>
                <SearchMatch text={item.description} query={search} truncate /></span>}
            <span className="dp-project-stats"><span>{folders} {folders === 1 ? "folder" : "folders"}</span><span>{requests} {requests === 1 ? "request" : "requests"}</span></span>
            <ArrowRight size={15} aria-hidden="true" />
          </>;
          return <li className="dp-project-row" key={item.id} data-editing={Boolean(editing)}>
            {editing ? <div className="dp-project-open">{content}</div> :
              <button type="button" id={`dp-resource-${item.id}`} className="dp-project-open" aria-label={`Open ${item.name}`} onClick={() => open(item.id)} onKeyDown={(event) => {
                if (!canEdit) return;
                if (event.key === "F2") { event.preventDefault(); rename(item); }
                if (event.key === "Delete") { event.preventDefault(); remove(item); }
              }}>{content}</button>}
            <ActionMenu label={`Actions for ${item.name}`} actions={[
              { label: "Open project", run: () => open(item.id) },
              ...(canEdit ? [
                { label: "Rename project", shortcut: "F2", separator: true, run: () => rename(item) },
                { label: "Edit project", run: () => edit(item) },
                { label: "New folder", run: () => createFolder(item) },
              ] : []),
              { label: "Duplicate project", disabled: true, status: "Pending", reason: "Project duplication is pending." },
              ...(canEdit ? [{ label: "Delete project", shortcut: "Delete", danger: true, run: () => remove(item) }] : []),
            ]} />
          </li>;
        })}
      </ul> : <Blank title={search ? "No matching projects" : "No projects yet"}
        action={(search || canEdit) && <Button onClick={search ? () => setQuery("") : create}>{search ? "Clear search" : "New project"}</Button>}>
        {search ? "Try a different project name or description." : canEdit ? "Create a project to organize requests and folders." : "Projects created by workspace editors will appear here."}
      </Blank>}
    </>}
  </section>;
}
