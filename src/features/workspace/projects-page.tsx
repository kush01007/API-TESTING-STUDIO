/** Purpose: Finds and opens workspace projects and exposes project management actions. */

import { ArrowRight, FolderKanban, Plus, Search } from "lucide-react";
import { useState, type RefObject } from "react";
import { ActionMenu, Button, EmptyState, LoadingState, Notice } from "@/features/playground/workspace-controls";
import type { WorkspaceLibraryActions } from "./workspace-library";
import type { ProjectCatalog } from "./project-catalog";

export function ProjectsPage({ catalog, activeProject, canEdit, actions, openProject }: {
  catalog: ProjectCatalog; activeProject?: string; canEdit: boolean;
  actions: RefObject<WorkspaceLibraryActions | null>; openProject: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const projects = catalog.projects?.filter((project) =>
    project.name.toLowerCase().includes(search) || project.description.toLowerCase().includes(search));
  const create = <Button variant="primary" onClick={() => actions.current?.project()}>
    <Plus size={15} aria-hidden="true" /> Create project
  </Button>;
  return <section className="mx-auto max-w-5xl space-y-4 pb-6" aria-labelledby="projects-title">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
      <div>
        <h1 id="projects-title" className="studio-page-title">Projects</h1>
        <p className="mt-1 text-secondary">Open a project to work with its collections, saved requests and environments.</p>
      </div>
      {canEdit && Boolean(catalog.projects?.length) && create}
    </div>
    {catalog.error && <Notice tone="error" action={<Button onClick={catalog.refresh} disabled={catalog.pending}>Retry</Button>}>{catalog.error}</Notice>}
    {catalog.pending && !catalog.projects && <LoadingState>Loading projects…</LoadingState>}
    {catalog.projects?.length === 0 && !catalog.error && <EmptyState icon={<FolderKanban size={18} aria-hidden="true" />} title="No projects yet" action={canEdit ? create : undefined}>
      {canEdit ? "Create a project to organize collections and save your first request." : "Projects created by your workspace editors will appear here."}
    </EmptyState>}
    {Boolean(catalog.projects?.length) && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative flex w-full max-w-sm items-center">
          <Search size={15} className="pointer-events-none absolute left-2.5 text-muted" aria-hidden="true" />
          <input aria-label="Search projects" placeholder="Search projects" type="search" value={query}
            onChange={(event) => setQuery(event.target.value)} className="studio-control w-full pl-8" />
        </label>
        <span role="status" className="text-xs text-secondary">{search ? `${projects?.length} of ` : ""}{catalog.projects?.length} {catalog.projects?.length === 1 ? "project" : "projects"}</span>
      </div>
      {!projects?.length ? <EmptyState compact icon={<Search size={18} aria-hidden="true" />} title="No matching projects" action={<Button onClick={() => setQuery("")}>Clear search</Button>}>
        Try a different name or description.
      </EmptyState> : <ul aria-label="Workspace projects" className="divide-y divide-line rounded-md border border-line bg-panel">
        {projects.map((project) => {
          const requestCount = project.collections.reduce((total, collection) => total + collection.requests.length, 0);
          return <li key={project.id} className="flex flex-wrap items-center gap-2 px-3 py-3 sm:flex-nowrap sm:gap-4 sm:px-4">
            <FolderKanban size={18} className="shrink-0 self-start text-muted" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold wrap-anywhere">{project.name}</h2>
              {project.description && <p className="mt-0.5 wrap-anywhere text-secondary">{project.description}</p>}
              <p className="mt-1 text-xs text-secondary">{project.collections.length} {project.collections.length === 1 ? "collection" : "collections"} · {requestCount} {requestCount === 1 ? "request" : "requests"}
                {activeProject === project.id && <span className="ml-2 font-medium text-accent-ink">Current project</span>}
              </p>
            </div>
            <div className="ml-auto flex items-center gap-1">
              <Button aria-label={`Open ${project.name}`} onClick={() => openProject(project.id)}>Open <ArrowRight size={13} aria-hidden="true" /></Button>
              {canEdit && <ActionMenu label={`Manage ${project.name}`} actions={[
                { label: "Create collection", run: () => actions.current?.collection(project) },
                { label: "Edit project", run: () => actions.current?.project(project) },
                { label: "Delete project", danger: true, run: () => actions.current?.deleteProject(project) },
              ]} />}
            </div>
          </li>;
        })}
      </ul>}
    </>}
  </section>;
}
