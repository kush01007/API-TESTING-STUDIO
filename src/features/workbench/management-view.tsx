/** Purpose: Presents workspace, account and preference settings in the approved settings layout. */

import { Activity, Braces, KeyRound, Mail, Monitor, Settings2, Shield, UserRound, UsersRound } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { AccountSettings, type AccountSettingsPanel } from "@/features/account/account-settings";
import { Button, Notice } from "@/features/playground/workspace-controls";
import { TeamSettings, type TeamSettingsPanel } from "@/features/workspace/team-settings";
import type { WorkspaceSummary } from "@/features/workspace/team-data";
import { Blank } from "./controls";
import { PageHeading } from "./page-heading";

const settingsGroups = [
  { label: "Workspace", links: [
    { id: "general", label: "General", icon: Settings2, description: "Manage workspace details and access." },
    { id: "members", label: "Members", icon: UsersRound, description: "Review who has access to this workspace." },
    { id: "invitations", label: "Invitations", icon: Mail, description: "Manage pending access to this workspace." },
    { id: "activity", label: "Activity", icon: Activity, description: "Review recent workspace changes." },
  ] },
  { label: "Account", links: [
    { id: "profile", label: "Profile", icon: UserRound, description: "Manage your display name and review your email." },
    { id: "authentication", label: "Authentication", icon: KeyRound, description: "Review your sign-in methods." },
    { id: "security", label: "Security", icon: Shield, description: "Manage your account password." },
    { id: "sessions", label: "Sessions", icon: Monitor, description: "Sign out of this browser or revoke all sessions." },
  ] },
  { label: "Preferences", links: [
    { id: "editor", label: "Editor", icon: Braces, description: "Set when the editor saves your requests." },
    { id: "appearance", label: "Appearance", icon: Monitor, description: "Set the color theme for this browser." },
  ] },
] as const;

type Panel = (typeof settingsGroups)[number]["links"][number]["id"];
const teamPanels: readonly Panel[] = ["general", "members", "invitations", "activity"];

type AccountProps = Omit<ComponentProps<typeof AccountSettings>, "account">;

export function ManagementView({ accountPage, workspace, account, accountProps, changed, onTeamDirty, onAccessError, retryAccount, editorSettings, appearance }: {
  accountPage: boolean; workspace?: WorkspaceSummary; account: ComponentProps<typeof AccountSettings>["account"] | null;
  accountProps: AccountProps; changed: () => void; onTeamDirty: (dirty: boolean) => void; onAccessError: (status: number) => void;
  retryAccount: () => void; editorSettings: ReactNode; appearance: ReactNode;
}) {
  const team = workspace?.type === "TEAM";
  const [workspacePanel, setWorkspacePanel] = useState<Panel>("general");
  const [accountPanel, setAccountPanel] = useState<Panel>(accountProps.notice ? "authentication" : "profile");
  const available = (id: Panel) => (!team && teamPanels.includes(id) ? id === "general" : id !== "invitations" || workspace?.role === "OWNER");
  const selected = accountPage ? accountPanel : workspacePanel;
  const groups = settingsGroups.map(({ label, links }) => ({ label, links: [...links].filter(({ id }) => available(id)) }));
  const group = groups.find(({ links }) => links.some(({ id }) => id === selected)) ?? groups[0];
  const page = group.links.find(({ id }) => id === selected) ?? group.links[0];
  const view = page.id;
  const Icon = page.icon;
  const setPanel = accountPage ? setAccountPanel : setWorkspacePanel;
  const showTeam = team && teamPanels.includes(view);
  const showAccount = group.label === "Account";

  return <div className="dp-page dp-workpage">
    <PageHeading icon={<Icon size={20} />} title={`${group.label} settings`} description={group.label === "Workspace"
      ? `Access and preferences for ${workspace?.name ?? "your workspace"}.` : group.label === "Account" ? "Profile and account access." : "Editor and appearance preferences."} />
    <div className="dp-workgrid dp-settings-grid">
      <nav className="dp-worknav dp-settings-nav" aria-label="Settings sections">
        {groups.map(({ label, links }) => <div key={label} className="dp-settings-group"><h2>{label}</h2>
          {links.map(({ id, label: name, icon: LinkIcon }) => <button key={id} type="button" aria-current={view === id ? "page" : undefined} onClick={() => setPanel(id)}>
            <LinkIcon size={15} aria-hidden="true" />{name}
          </button>)}
        </div>)}
      </nav>
      <section className="dp-workpane" aria-label={page.label}>
        <div className="dp-pane-heading"><div><h2>{page.label}</h2><p>{page.description}</p></div></div>
        <div className="dp-pane-body dp-settings-body">
          {team && <TeamSettings workspace={workspace} changed={changed} exited={changed} onDirty={onTeamDirty} onAccessError={onAccessError}
            panel={showTeam ? view as TeamSettingsPanel : null} onPanelChange={setPanel} />}
          {!team && view === "general" && (workspace ? <div className="dp-aligned-form">
            <label><span>Workspace name</span><input className="studio-control" value={workspace.name} readOnly /></label>
            <label><span>Visibility<small>Only your account can access this workspace.</small></span><input className="studio-control" value="Private workspace" readOnly /></label>
          </div> : <Blank title="Workspace unavailable">Choose an available workspace to review its details.</Blank>)}
          {account ? <AccountSettings {...accountProps} account={account} embedded panel={showAccount ? view as AccountSettingsPanel : null} />
            : showAccount && <Notice tone="error" action={<Button onClick={retryAccount}>Retry</Button>}>Account details are temporarily unavailable.</Notice>}
          <div hidden={view !== "editor"}>{editorSettings}</div>
          <div hidden={view !== "appearance"}>{appearance}</div>
        </div>
      </section>
    </div>
  </div>;
}
