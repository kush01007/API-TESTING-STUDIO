/** Purpose: Presents searchable, authenticated workspace projects in the approved workbench layout. */

import { useState } from "react";
import { ArrowRight, FolderKanban, Plus } from "lucide-react";
import { Button, Notice } from "@/features/playground/workspace-controls";
import type { ProjectCatalog } from "@/features/workspace/project-catalog";
import type { WorkspaceSummary } from "@/features/workspace/team-data";
import type { ProjectSummary } from "@/features/workspace/workspace-data";
import { ActionMenu } from "./action-menu";
import { Blank, InlineName, SearchField, SearchMatch, type NameEditor } from "./controls";

export function WorkbenchProjects({ catalog, workspace, canEdit, create, open, createWorkspace, edit, rename, createFolder, remove, renaming }: {
  catalog: ProjectCatalog; workspace?: WorkspaceSummary; canEdit: boolean; create: () => void; open: (id: string) => void;
  createWorkspace: () => void; edit: (item: ProjectSummary) => void; rename: (item: ProjectSummary) => void;
  createFolder: (item: ProjectSummary) => void; remove: (item: ProjectSummary) => void;
  renaming?: { id: string; editor: NameEditor };
}) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const rows = catalog.projects?.filter(({ name, description }) => `${name} ${description}`.toLowerCase().includes(search));
  const createButton = <Button variant="primary" onClick={create}><Plus size={15} />Create project</Button>;
  return <section className="dp-page" aria-labelledby="dp-projects-title">
    <div className="dp-page-heading dp-page-title">
      <div><h1 id="dp-projects-title">Projects</h1><p>Open a project to work with its folders, requests and environments.</p></div>
      <div className="flex flex-wrap gap-2"><Button onClick={createWorkspace}>Create team workspace</Button>
        {canEdit && Boolean(catalog.projects?.length) && createButton}</div>
    </div>
    {!workspace && <Blank title="Workspace unavailable">Choose a workspace or try reloading your workspace list.</Blank>}
    {workspace && catalog.error && <Notice tone="error" action={<Button onClick={catalog.refresh}>Retry projects</Button>}>{catalog.error}</Notice>}
    {workspace && catalog.pending && !catalog.projects && <p role="status">Loading projects…</p>}
    {catalog.projects?.length === 0 && <Blank title="No projects yet" action={canEdit && createButton}>
      {canEdit ? "Create a project to organize your requests." : "Projects created by workspace editors will appear here."}
    </Blank>}
    {!!catalog.projects?.length && <>
      <div className="dp-project-filter"><SearchField label="Search projects" value={query} onChange={setQuery} /></div>
      {!rows?.length ? <Blank title="No matching projects" action={<Button onClick={() => setQuery("")}>Clear search</Button>}>Try a different name or description.</Blank> :
        <ul className="dp-project-list" aria-label="Workspace projects">
          {rows.map((item) => <li key={item.id} className="dp-project-row">
            {renaming?.id === item.id ? <div className="dp-project-open"><div className="dp-project-info">
              <InlineName label="Rename project" {...renaming.editor} />
            </div></div> : <button id={`dp-resource-${item.id}`} type="button" className="dp-project-open" aria-label={`Open ${item.name}`}
              onClick={() => open(item.id)} onKeyDown={(event) => { if (canEdit && event.key === "F2") { event.preventDefault(); rename(item); } }}>
              <span className="dp-request-icon dp-project-icon"><FolderKanban size={16} /></span>
              <span className="dp-project-info"><strong><SearchMatch text={item.name} query={search} /></strong>
                {item.description && <span><SearchMatch text={item.description} query={search} /></span>}</span>
              <span className="dp-project-stats">{item.collections.length} {item.collections.length === 1 ? "folder" : "folders"}
                <span>{item.collections.reduce((count, folder) => count + folder.requests.length, 0)} requests</span></span><ArrowRight size={15} />
            </button>}
            {canEdit && <ActionMenu label={`Manage ${item.name}`} actions={[
              { label: "New folder", run: () => createFolder(item) },
              { label: "Rename project", shortcut: "F2", run: () => rename(item) },
              { label: "Edit project", run: () => edit(item) },
              { label: "Delete project", danger: true, run: () => remove(item) },
            ]} />}
          </li>)}
        </ul>}
    </>}
  </section>;
}
