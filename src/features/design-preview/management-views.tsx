/** Purpose: Displays the preview's project catalog, workspace access and account settings. */

import { useId, useRef, useState, type ReactNode } from "react";
import { Activity, ArrowRight, Folder, FolderKanban, KeyRound, Mail, Monitor, Plus, Settings2, Shield, UserRound, UsersRound } from "lucide-react";
import { Button, Dropdown } from "@/features/playground/workspace-controls";
import { ActionMenu } from "@/features/workbench/action-menu";
import { ActionButton, Blank, Dialog, InlineName, SearchField, SearchMatch, type Notify, type Prompt } from "./preview-controls";
import { useUnsavedPage } from "./preview-interactions";
import type { Project, View } from "./demo-data";

const settingsGroups = [
  { label: "Workspace", links: [
    { id: "workspace", label: "General", icon: Settings2 },
    { id: "members", label: "Members", icon: UsersRound },
    { id: "invitations", label: "Invitations", icon: Mail },
    { id: "activity", label: "Activity", icon: Activity },
  ] },
  { label: "Account", links: [
    { id: "account", label: "Profile", icon: UserRound },
    { id: "authentication", label: "Authentication", icon: KeyRound },
    { id: "security", label: "Security", icon: Shield },
    { id: "sessions", label: "Sessions", icon: Monitor },
  ] },
] as const;

export const settingsViews: readonly View[] = settingsGroups.flatMap(({ links }) => links.map(({ id }) => id));
export type ActivityEntry = { id: string; at: number; message: string; detail: string };

export function PageHeading({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <header className="dp-page-heading"><div className="dp-page-title"><span className="dp-page-icon">{icon}</span><div><h1>{title}</h1><p>{description}</p></div></div>{action}</header>;
}

export function ProjectsView({ projects, open, create, edit, editNames, changeName, finishName, duplicate, remove }: {
  projects: Project[]; open: (id: string) => void; create: () => void; edit: (project: Project) => void; duplicate: (project: Project) => void; remove: (project: Project) => void;
  editNames: Record<string, { value: string }>; changeName: (id: string, value: string) => void;
  finishName: (project: Project, restoreFocus: boolean, name?: string) => void;
}) {
  const [search, setSearch] = useState("");
  const rows = projects.filter((project) => `${project.name} ${project.description}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="dp-page dp-workpage dp-projects-page">
    <PageHeading icon={<FolderKanban size={20} />} title="Projects" description="Browse the APIs, folders and saved requests in this workspace."
      action={<Button id="dp-create-project" variant="primary" onClick={create}><Plus size={15} />New project</Button>} />
    <div className="dp-page-tools"><SearchField label="Search projects" value={search} onChange={setSearch} /><span>{rows.length} {rows.length === 1 ? "project" : "projects"} · Demo catalog</span></div>
    {rows.length ? <div className="dp-project-list">
      {rows.map((project) => {
        const folders = project.folders.length;
        const requests = project.folders.reduce((total, folder) => total + folder.requests.length, 0);
        const name = editNames[project.id];
        const content = <>
          <span className="dp-project-icon"><Folder size={17} /></span>
          {name ? <div className="dp-project-info"><InlineName label="Rename project"
            input={{ value: name.value, change: (value) => changeName(project.id, value) }}
            commit={(value) => finishName(project, true, value)} cancel={(restoreFocus) => finishName(project, restoreFocus)} />
            <SearchMatch text={project.description} query={search} truncate /></div>
            : <span className="dp-project-info"><strong><SearchMatch text={project.name} query={search} /></strong>
              <SearchMatch text={project.description} query={search} truncate /></span>}
          <span className="dp-project-stats"><span>{folders} {folders === 1 ? "folder" : "folders"}</span><span>{requests} {requests === 1 ? "request" : "requests"}</span></span>
          <ArrowRight size={15} />
        </>;
        return <div className="dp-project-row" key={project.id} data-editing={Boolean(name)}>
        {name ? <div className="dp-project-open">{content}</div> :
          <button type="button" id={`dp-project-open-${project.id}`} className="dp-project-open" onClick={() => open(project.id)} onKeyDown={(event) => {
            if (event.key === "F2") { event.preventDefault(); edit(project); }
            if (event.key === "Delete") { event.preventDefault(); remove(project); }
          }}>{content}</button>}
        <ActionMenu label={`Actions for ${project.name}`} actions={[
          { label: "Open project", run: () => open(project.id) }, { label: "Rename project", shortcut: "F2", separator: true, run: () => edit(project) },
          { label: "Duplicate project", run: () => duplicate(project) }, { label: "Delete project", shortcut: "Delete", run: () => remove(project), danger: true },
        ]} />
        </div>;
      })}
    </div> : <Blank title={search ? "No matching projects" : "No projects yet"}
      action={<Button onClick={search ? () => setSearch("") : create}>{search ? "Clear search" : "New project"}</Button>}>
      {search ? "Try a different project name or description." : "Create a project to organize requests and folders."}
    </Blank>}
  </div>;
}

type Member = { name: string; email: string; role: string; initials: string };
const initialMembers: Member[] = [
  { name: "Maya Chen", email: "maya.chen@example.test", role: "Owner", initials: "MC" },
  { name: "Jordan Park", email: "jordan.park@example.test", role: "Editor", initials: "JP" },
  { name: "Sam Rivera", email: "sam.rivera@example.test", role: "Viewer", initials: "SR" },
];
const roles = [{ value: "Editor", label: "Editor" }, { value: "Viewer", label: "Viewer" }];

function SettingsNameForm({ label, description, name, draft, setDraft, save, action, children }: {
  label: string; description: string; name: string; draft: string | null; setDraft: (value: string | null) => void;
  save: (value: string) => void; action: string; children: ReactNode;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const id = useId();
  const value = draft ?? name;
  const dirty = value !== name;
  return <form className="dp-aligned-form" noValidate onSubmit={(event) => {
    event.preventDefault();
    if (!dirty) return;
    if (!value.trim()) { setError("Enter a name."); field.current?.focus(); return; }
    setDraft(null);
    if (value.trim() !== name) save(value.trim());
  }}>
    <label><span>{label}<small>{description}</small></span><span>
      <input ref={field} className="studio-control" value={value} required maxLength={70} aria-invalid={Boolean(error)} aria-describedby={error ? id : undefined}
        onChange={(event) => { setDraft(event.target.value); setError(""); }} />
      {error && <small id={id} role="alert" className="dp-field-error">{error}</small>}
    </span></label>
    {children}
    <div className="dp-aligned-actions">
      {dirty && <span className="dp-status" data-tone="warning">Unsaved changes</span>}
      <ActionButton type="submit" variant="primary" reason={dirty ? undefined : "Edit the name to save changes."}>{action}</ActionButton>
    </div>
  </form>;
}

export function SettingsView({ view, visible, navigate, workspaceName, rename, profile, setProfile, notify, prompt, activity, record }: {
  view: View; visible: boolean; navigate: (view: View) => void; workspaceName: string; rename: (name: string) => void;
  profile: string; setProfile: (name: string) => void; notify: Notify; prompt: (value: Prompt) => void;
  activity: ActivityEntry[]; record: (message: string, detail: string) => void;
}) {
  const [members, setMembers] = useState(initialMembers);
  const [invitations, setInvitations] = useState([{ email: "alex.morgan@example.test", role: "Editor" }]);
  const [search, setSearch] = useState("");
  const [invite, setInvite] = useState(false);
  const [role, setRole] = useState("Editor");
  const [inviteError, setInviteError] = useState("");
  const [emailDraft, setEmailDraft] = useState("");
  const [workspaceDraft, setWorkspaceDraft] = useState<string | null>(null);
  const [profileDraft, setProfileDraft] = useState<string | null>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);
  const inviteErrorId = useId();
  useUnsavedPage((workspaceDraft !== null && workspaceDraft !== workspaceName) || (profileDraft !== null && profileDraft !== profile) || Boolean(emailDraft));
  const section = settingsGroups[1].links.some(({ id }) => id === view) ? settingsGroups[1] : settingsGroups[0];
  const page = section.links.find(({ id }) => view === id) ?? section.links[0];
  const PageIcon = page.icon;
  const shownMembers = members.filter(({ name, email, role }) => `${role === "Owner" ? profile : name} ${email} ${role}`.toLowerCase().includes(search.trim().toLowerCase()));
  const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

  function log(message: string, detail: string) {
    record(message, detail);
    notify(message);
  }
  return <div className="dp-page dp-workpage">
    <PageHeading icon={<PageIcon size={20} />} title={section.label === "Account" ? "Account settings" : "Workspace settings"}
      description={section.label === "Account" ? "Profile and account access preview." : `Access and preferences for ${workspaceName}.`} action={<span className="dp-preview-chip">{section.label === "Account" ? "Demo account" : "Demo workspace"}</span>} />
    <div className="dp-workgrid dp-settings-grid">
      <nav className="dp-worknav dp-settings-nav" aria-label="Settings sections">
        {settingsGroups.map((group) => <div key={group.label} className="dp-settings-group"><h2>{group.label}</h2>
          {group.links.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={view === id ? "page" : undefined} onClick={() => navigate(id)}>
            <Icon size={15} />{label}
          </button>)}
        </div>)}
      </nav>
      <section className="dp-workpane" aria-label={page.label}>
        <div className="dp-pane-heading">
          <div><h2>{page.label}</h2><p>{view === "activity" ? "Changes made in this preview session." : view === "members" ? "Review access and change demonstration roles." :
            view === "invitations" ? "Manage pending demo invitations." : view === "workspace" ? "Manage the workspace display name and visibility." : "Review the selected account section."}</p></div>
          {view === "members" && <Button onClick={() => navigate("invitations")}>Manage invitations</Button>}
          {view === "invitations" && <Button variant="primary" onClick={() => { submitted.current = false; setInvite(true); }}><Plus size={14} />{emailDraft ? "Resume invitation" : "Invite member"}</Button>}
        </div>
        <div className="dp-pane-body dp-settings-body">
          {view === "workspace" && <SettingsNameForm key="workspace-name" label="Workspace name" description="Displayed in the workspace switcher." name={workspaceName}
            draft={workspaceDraft} setDraft={setWorkspaceDraft} action="Save changes" save={(value) => { rename(value); log("Workspace renamed", value); }}>
            <label><span>Visibility<small>Workspace access follows membership.</small></span><input className="studio-control" value="Private workspace" readOnly /></label>
          </SettingsNameForm>}
          {view === "account" && <SettingsNameForm key="profile-name" label="Display name" description="Used in the preview account menu." name={profile}
            draft={profileDraft} setDraft={setProfileDraft} action="Save profile" save={(value) => { setProfile(value); log("Demo profile saved", value); }}>
            <label><span>Email address</span><input className="studio-control" value="maya.chen@example.test" readOnly /></label>
          </SettingsNameForm>}
          {view === "authentication" && <div className="dp-settings-detail"><h3>Sign-in methods</h3><p>Password <span className="dp-preview-chip">Demo profile</span></p><p>Connected providers are available when signed-in account data is connected.</p></div>}
          {view === "security" && <div className="dp-settings-detail"><h3>Password management</h3><p>Password changes and security actions require a signed-in account.</p><span className="dp-preview-chip">Placement preview</span></div>}
          {view === "sessions" && <Blank title="Session data unavailable">Signed-in sessions and device details appear here when account data is connected.</Blank>}
          {view === "members" && <>
            <div className="dp-pane-toolbar"><SearchField label="Find members" value={search} onChange={setSearch} /><span>{shownMembers.length} {shownMembers.length === 1 ? "member" : "members"}</span></div>
            {shownMembers.length ? <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Member</th><th>Role</th><th aria-label="Actions" /></tr></thead><tbody>
              {shownMembers.map((member) => <tr key={member.email}><td><div className="dp-member"><span className="dp-avatar">{member.initials}</span><span><strong><SearchMatch text={member.role === "Owner" ? profile : member.name} query={search} /></strong><small><SearchMatch text={member.email} query={search} /></small></span></div></td>
                <td>{member.role === "Owner" ? <span className="dp-preview-chip"><SearchMatch text="Owner" query={search} /></span> : <Dropdown label={`Role for ${member.name}`} value={member.role} options={roles.map((entry) => ({ ...entry, content: <SearchMatch text={entry.label} query={search} /> }))}
                  onChange={(newRole) => { if (newRole !== member.role) { setMembers(members.map((entry) => entry.email === member.email ? { ...entry, role: newRole } : entry)); log("Member role updated", `${member.name} · ${newRole}`); } }} />}</td>
                <td>{member.role !== "Owner" && <ActionMenu label={`Actions for ${member.name}`} actions={[{ label: "Remove member", danger: true, run: () => prompt({
                  title: "Remove demo member?", description: `Remove ${member.name} from this workspace preview.`, action: "Remove member", danger: true,
                  run: () => { setMembers(members.filter(({ email }) => email !== member.email)); log("Member removed", member.name); },
                }) }]} />}</td></tr>)}
            </tbody></table></div> : <Blank title="No matching members" action={<Button onClick={() => setSearch("")}>Clear search</Button>}>Try another name, email, or role.</Blank>}
          </>}
          {view === "invitations" && (invitations.length ? <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Email</th><th>Role</th><th>Status</th><th aria-label="Actions" /></tr></thead><tbody>
            {invitations.map(({ email, role }) => <tr key={email}><td>{email}</td><td>{role}</td><td><span className="dp-status" data-tone="warning">Pending</span></td><td><ActionMenu label={`Actions for ${email}`}
              actions={[{ label: "Cancel invitation", danger: true, run: () => prompt({ title: "Cancel demo invitation?", description: email, action: "Cancel invitation", danger: true, run: () => {
                setInvitations(invitations.filter((entry) => entry.email !== email)); log("Invitation canceled", email);
              } }) }]} /></td></tr>)}
          </tbody></table></div> : <Blank title="No pending invitations">Create a demo invitation to review how pending access is managed.</Blank>)}
          {view === "activity" && (activity.length ? <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Action</th><th>Details</th><th>When</th></tr></thead><tbody>
            {activity.map((entry) => <tr key={entry.id}><td>{entry.message}</td><td>{entry.detail}</td><td><time dateTime={new Date(entry.at).toISOString()}>{time.format(entry.at)}</time></td></tr>)}
          </tbody></table></div> : <Blank title="No activity in this session" action={<Button onClick={() => navigate("members")}>Review members</Button>}>Workspace changes made in this preview will appear here.</Blank>)}
        </div>
      </section>
    </div>
    {invite && visible && view === "invitations" && <Dialog title="Invite a demo member" description="Creates a pending record for this preview session." close={() => setInvite(false)}>
      <form className="dp-settings-form" noValidate onSubmit={(event) => {
        event.preventDefault();
        if (submitted.current) return;
        const email = emailDraft.trim().toLowerCase();
        const error = !email || !emailField.current?.validity.valid ? "Enter a valid email address."
          : invitations.some((entry) => entry.email === email) || members.some((entry) => entry.email === email) ? "This address is already a member or has a pending invitation." : "";
        if (error) { setInviteError(error); emailField.current?.focus(); return; }
        submitted.current = true;
        setInvitations((items) => [...items, { email, role }]); setInvite(false); setEmailDraft(""); setRole("Editor"); log("Demo invitation created", `${email} · ${role}`);
      }}>
        <label className="dp-field">Email address<input ref={emailField} data-initial-focus className="studio-control" name="email" type="email" required value={emailDraft} maxLength={254}
          aria-invalid={Boolean(inviteError)} aria-describedby={inviteError ? inviteErrorId : undefined} onChange={(event) => { setEmailDraft(event.target.value); setInviteError(""); }} />
          {inviteError && <span id={inviteErrorId} role="alert" className="text-negative">{inviteError}</span>}</label>
        <div className="dp-field">Role<Dropdown label="Invitation role" value={role} options={roles} onChange={setRole} /></div>
        <div className="dp-dialog-actions"><Button onClick={() => { setEmailDraft(""); setRole("Editor"); setInviteError(""); setInvite(false); }}>Discard</Button><Button type="submit" variant="primary">Create invitation</Button></div>
      </form>
    </Dialog>}
  </div>;
}
