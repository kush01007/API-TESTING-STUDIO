/** Purpose: Restores workspace and project navigation from the URL. */

const sections = ["projects", "request", "tests", "regression", "chains", "openapi", "environments", "settings"] as const;
export type WorkspaceSection = (typeof sections)[number];

export function workspaceSection(view: unknown): WorkspaceSection {
  return sections.find((section) => section === view) ?? "projects";
}

export function workspaceLocation(url: URL, workspace: string | undefined, project: string | undefined, view: WorkspaceSection | "account") {
  for (const [key, value] of [["workspace", workspace], ["project", project], ["view", view]] as const) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  url.hash = "";
  return url;
}
