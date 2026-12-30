/** Purpose: Presents workspace, account and preference settings in the approved settings layout. */

import { Activity, Bell, Braces, KeyRound, Mail, MessageSquare, Monitor, Settings2, Shield, UserRound, UsersRound } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { AccountSettings, type AccountSettingsPanel } from "@/features/account/account-settings";
import { Button, ConfirmButton, Notice } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import { TeamSettings, type TeamSettingsPanel } from "@/features/workspace/team-settings";
import type { WorkspaceSummary } from "@/features/workspace/team-data";
import { Blank } from "./controls";
import { PageHeading } from "./page-heading";
import { CiSettings, type CiSetup } from "./ci-settings";
import { AiSettingsView } from "./ai-settings-view";
import { NotificationSettings } from "./notification-settings";
import type { AlertTarget } from "@/features/workspace/notification-data";

const settingsGroups = [
  { label: "Workspace", links: [
    { id: "general", label: "General", icon: Settings2, description: "Manage workspace details and access." },
    { id: "members", label: "Members", icon: UsersRound, description: "Review who has access to this workspace." },
    { id: "invitations", label: "Invitations", icon: Mail, description: "Manage pending access to this workspace." },
    { id: "activity", label: "Activity", icon: Activity, description: "Review recent workspace changes." },
    { id: "integrations", label: "Integrations", icon: Braces, description: "Set up Local Agents, terminal and GitHub Actions." },
    { id: "ai", label: "AI", icon: MessageSquare, description: "Configure test generation, provider access and privacy." },
    { id: "notifications", label: "Notifications", icon: Bell, description: "Manage preferences, alert rules and delivery channels." },
  ] },
  { label: "Account", links: [
    { id: "profile", label: "Profile", icon: UserRound, description: "Manage your display name and review your email." },
    { id: "authentication", label: "Authentication", icon: KeyRound, description: "Review your sign-in methods." },
    { id: "security", label: "Security", icon: Shield, description: "Manage your account password." },
    { id: "sessions", label: "Sessions", icon: Monitor, description: "Sign out of this browser or revoke all sessions." },
    { id: "tokens", label: "Access tokens", icon: KeyRound, description: "Manage scoped personal and workspace credentials." },
  ] },
  { label: "Preferences", links: [
    { id: "editor", label: "Editor", icon: Braces, description: "Set when the editor saves your requests." },
    { id: "appearance", label: "Appearance", icon: Monitor, description: "Set the color theme for this browser." },
  ] },
] as const;

type Panel = (typeof settingsGroups)[number]["links"][number]["id"];
const teamPanels: readonly Panel[] = ["general", "members", "invitations", "activity"];

type AccountProps = Omit<ComponentProps<typeof AccountSettings>, "account">;

export function ManagementView({ accountPage, workspace, account, accountProps, changed, onTeamDirty, onAccessError, retryAccount, editorSettings, appearance, ciSetup, alertTarget, clearTarget, showInvitations, clearInvitations }: {
  showInvitations: boolean; clearInvitations: () => void;
  alertTarget?: AlertTarget; clearTarget: () => void;
  accountPage: boolean; workspace?: WorkspaceSummary; account: ComponentProps<typeof AccountSettings>["account"] | null;
  accountProps: AccountProps; changed: () => void; onTeamDirty: (dirty: boolean) => void; onAccessError: (status: number) => void;
  retryAccount: () => void; editorSettings: ReactNode; appearance: ReactNode; ciSetup?: CiSetup;
}) {
  const team = workspace?.type === "TEAM";
  const [workspacePanel, setWorkspacePanel] = useState<Panel>(ciSetup ? "integrations" : "general");
  const [accountPanel, setAccountPanel] = useState<Panel>(accountProps.notice ? "authentication" : "profile");
  const available = (id: Panel) => (!team && teamPanels.includes(id) ? id === "general" : id !== "invitations" || workspace?.role === "OWNER");
  const selected = accountPage ? accountPanel : alertTarget ? "notifications" : showInvitations ? "invitations" : workspacePanel;
  const groups = settingsGroups.map(({ label, links }) => ({ label, links: [...links].filter(({ id }) => available(id)) }));
  const group = groups.find(({ links }) => links.some(({ id }) => id === selected)) ?? groups[0];
  const page = group.links.find(({ id }) => id === selected) ?? group.links[0];
  const view = page.id;
  const Icon = page.icon;
  const setPanel = (panel: Panel) => { clearInvitations(); clearTarget(); (accountPage ? setAccountPanel : setWorkspacePanel)(panel); };
  const showTeam = team && teamPanels.includes(view);
  const showAccount = group.label === "Account" && view !== "tokens";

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
          {!team && view === "general" && (workspace ? <PrivateSettings key={workspace.id} workspace={workspace} changed={changed} onDirty={onTeamDirty} />
            : <Blank title="Workspace unavailable">Choose an available workspace to review its details.</Blank>)}
          {account ? <AccountSettings {...accountProps} account={account} embedded panel={showAccount ? view as AccountSettingsPanel : null} />
            : showAccount && <Notice tone="error" action={<Button onClick={retryAccount}>Retry</Button>}>Account details are temporarily unavailable.</Notice>}
          <div hidden={view !== "editor"}>{editorSettings}</div>
          <div hidden={view !== "appearance"}>{appearance}</div>
          {(view === "integrations" || view === "tokens") && (workspace
            ? <CiSettings key={workspace.id + view} workspace={workspace} view={view} initialSetup={ciSetup} />
            : <Blank title="Workspace unavailable">Choose a workspace to manage its integrations.</Blank>)}
          {view === "notifications" && workspace && <NotificationSettings key={workspace.id + (alertTarget?.id ?? "")}
            workspaceId={workspace.id} target={alertTarget} clearTarget={() => { clearTarget(); setWorkspacePanel("notifications"); }} />}
          {view === "ai" && (workspace ? <AiSettingsView key={workspace.id} workspaceId={workspace.id} />
            : <Blank title="Workspace unavailable">Choose a workspace to manage its AI settings.</Blank>)}
        </div>
      </section>
    </div>
  </div>;
}

function PrivateSettings({ workspace, changed, onDirty }: { workspace: WorkspaceSummary; changed: () => void; onDirty: (value: boolean) => void }) {
  const [name, setName] = useState(workspace.name);
  const [description, setDescription] = useState(workspace.description ?? "");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const dirty = name !== workspace.name || description !== (workspace.description ?? "");
  async function submit(method: "PATCH" | "DELETE") {
    if (pending) return false;
    setPending(true);
    setError("");
    try {
      await teamRequest("teams", method, { workspaceId: workspace.id, name, description });
      onDirty(false);
      changed();
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update this workspace.");
      return false;
    } finally { setPending(false); }
  }
  return <form className="dp-aligned-form" onSubmit={(event) => { event.preventDefault(); void submit("PATCH"); }}>
    <label><span>Workspace name</span><input className="studio-control" value={name} maxLength={100} required disabled={pending}
      onChange={(event) => { setName(event.target.value); onDirty(event.target.value !== workspace.name || description !== (workspace.description ?? "")); }} /></label>
    <label><span>Description</span><textarea className="studio-control" rows={2} maxLength={500} value={description} disabled={pending}
      onChange={(event) => { setDescription(event.target.value); onDirty(event.target.value !== (workspace.description ?? "") || name !== workspace.name); }} /></label>
    <p>Only your account has access. {workspace.type === "PERSONAL" && "This is your default workspace."}</p>
    {error && <Notice tone="error">{error}</Notice>}
    <div className="dp-actions"><Button type="submit" variant="primary" disabled={pending || !dirty || !name.trim()}>Save workspace</Button>
      {workspace.type === "PRIVATE" && <ConfirmButton disabled={pending} title="Delete private workspace?"
        description="This permanently deletes its projects and saved resources." onConfirm={() => submit("DELETE")}>Delete workspace</ConfirmButton>}</div>
  </form>;
}
