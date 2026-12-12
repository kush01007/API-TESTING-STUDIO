/** Purpose: Selects a workspace, opens team settings and creates new teams in the sidebar. */

import { Building2, Plus } from "lucide-react";
import { useState } from "react";
import { Button, Dropdown } from "@/features/playground/workspace-controls";
import { WorkspaceDialog } from "./workspace-library";
import { teamRequest } from "./team-client";
import type { WorkspaceSummary } from "./team-data";

export function WorkspaceSwitcher({ active, workspaces, onSelect, onCreate }: {
  active?: WorkspaceSummary; workspaces: WorkspaceSummary[]; onSelect: (id: string) => void;
  onCreate: (workspace: WorkspaceSummary) => void;
}) {
  const [creating, setCreating] = useState(false);
  return <section aria-label="Workspace selection" className="mb-3 space-y-1.5 border-b border-line pb-3">
    <div className="flex min-w-0 items-center gap-1.5">
      <Dropdown className="min-w-0 flex-1" label="Select workspace" value={active?.id ?? ""}
        prefix={<Building2 size={15} className="shrink-0 text-secondary" aria-hidden="true" />}
        options={workspaces.map(({ id, name, type }) => ({ value: id, label: type === "PERSONAL" ? `${name} (private)` : name }))}
        disabled={!workspaces.length} onChange={onSelect} />
    </div>
    {active?.role === "VIEWER" && <p className="px-1 text-xs text-secondary">Viewer · Read-only access</p>}
    <Button variant="quiet" className="min-h-7 px-1.5" onClick={() => setCreating(true)}><Plus size={14} aria-hidden="true" /> Create team workspace</Button>
    {creating && <WorkspaceDialog collections={[]} initialCollection="" onClose={() => setCreating(false)} dialog={{
      title: "Create team workspace", action: "Create workspace", name: "",
      run: async (name) => { onCreate(await teamRequest<WorkspaceSummary>("teams", "POST", { name })); },
    }} />}
  </section>;
}
