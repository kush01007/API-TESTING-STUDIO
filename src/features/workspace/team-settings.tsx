/** Purpose: Presents team settings, membership, invitations and activity with role-aware actions. */

"use client";

import { History, MailPlus } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { Button, ConfirmButton, Dropdown, EmptyState, LoadingState, Notice, StatusBadge, Tabs, TabPanel } from "@/features/playground/workspace-controls";
import { teamRequest, WorkspaceRequestError } from "./team-client";
import type { InvitedRole, WorkspaceActivity, WorkspaceInvitation, WorkspaceMember, WorkspaceSummary } from "./team-data";

const sections = [["general", "General"], ["members", "Members"], ["invitations", "Invitations"], ["activity", "Activity"]] as const;
type Section = (typeof sections)[number][0];
type Settings = { workspace: WorkspaceSummary; members: WorkspaceMember[]; invitations: WorkspaceInvitation[] };
type ActivityPage = { items: WorkspaceActivity[]; next: string | null };
const assignableRoles = [{ value: "EDITOR", label: "Editor" }, { value: "VIEWER", label: "Viewer" }] as const;
const roleName = { OWNER: "Owner", EDITOR: "Editor", VIEWER: "Viewer" };
const formatTime = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const activityLabel = (item: WorkspaceActivity) => item.action === "invited" ? "invitation sent" : `${item.resourceType} ${item.action}`;

function InviteDialog({ invite }: { invite: (email: string, role: InvitedRole) => Promise<boolean> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitedRole>("EDITOR");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      if (await invite(email, role)) {
        dialog.current?.close();
        setEmail("");
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not invite the member.");
    } finally { setPending(false); }
  }
  return <>
    <Button variant="primary" onClick={() => { setError(""); dialog.current?.showModal(); }}><MailPlus size={15} aria-hidden="true" /> Invite member</Button>
    <dialog ref={dialog} aria-labelledby="team-invite-title" onCancel={(event) => { if (pending) event.preventDefault(); }}
      className="studio-dialog">
      <form className="space-y-3" onSubmit={submit}>
        <h3 id="team-invite-title" className="studio-section-title">Invite a member</h3>
        <label className="block">Email address<input className="studio-control mt-1 block w-full" type="email" value={email}
          onChange={(event) => setEmail(event.target.value)} required autoFocus maxLength={320} disabled={pending} /></label>
        <label className="block">Role<select className="studio-control mt-1 block w-full" value={role}
          onChange={(event) => setRole(event.target.value === "VIEWER" ? "VIEWER" : "EDITOR")} disabled={pending}>
          {assignableRoles.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <p className="text-xs text-secondary">{role === "EDITOR" ? "Editors can edit resources and run sandbox tests." : "Viewers can browse resources and activity."}</p>
        {error && <p role="alert" className="text-negative">{error}</p>}
        <div className="flex justify-end gap-2"><Button onClick={() => dialog.current?.close()} disabled={pending}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={pending}>{pending ? "Sending…" : "Send invitation"}</Button></div>
      </form>
    </dialog>
  </>;
}

function TeamActivity({ workspaceId }: { workspaceId: string }) {
  const [page, setPage] = useState<ActivityPage | null>(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [revision, setRevision] = useState(0);
  const query = `activity?${new URLSearchParams({ workspaceId })}`;
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<ActivityPage>(query, "GET", undefined, controller.signal).then((data) => {
      if (!controller.signal.aborted) { setPage(data); setError(""); }
    }).catch((problem) => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [query, revision]);

  async function loadMore(cursor: string) {
    setLoadingMore(true);
    setError("");
    try {
      const result = await teamRequest<ActivityPage>(`${query}&after=${encodeURIComponent(cursor)}`);
      setPage((previous) => ({ items: [...(previous?.items ?? []), ...result.items], next: result.next }));
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not load activity."); }
    finally { setLoadingMore(false); }
  }
  return <div className="space-y-3">
    {error && <Notice tone="error" action={<Button onClick={() => {
      setError("");
      if (page?.next) void loadMore(page.next);
      else setRevision((value) => value + 1);
    }}>Retry</Button>}>{error}</Notice>}
    {!page && !error && <LoadingState>Loading activity…</LoadingState>}
    {page && !page.items.length && !error && <EmptyState compact icon={<History size={17} aria-hidden="true" />} title="No collaboration activity yet">
      Workspace changes and invitations will appear here.
    </EmptyState>}
    {page && page.items.length > 0 && <ul className="divide-y divide-line border-y border-line">
      {page.items.map((item) => <li key={item.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2">
        <span className="min-w-0 wrap-anywhere"><strong className="font-medium">{item.actor?.name ?? "Former member"}</strong> · {activityLabel(item)}
          <code title={item.resourceId} className="ml-2 text-xs text-secondary">{item.resourceId.slice(0, 8)}</code></span>
        <time dateTime={item.createdAt} className="text-xs text-secondary">{formatTime(item.createdAt)}</time>
      </li>)}
    </ul>}
    {page?.next && <Button disabled={loadingMore} onClick={() => loadMore(page.next!)}>{loadingMore ? "Loading…" : "Load older activity"}</Button>}
  </div>;
}

export function TeamSettings({ workspace, changed, exited, embedded = false, onDirty, onAccessError }: {
  workspace: WorkspaceSummary; changed: () => void; exited: () => void; embedded?: boolean;
  onDirty?: (dirty: boolean) => void; onAccessError?: (status: number) => void;
}) {
  const mutation = useRef(false);
  const [section, setSection] = useState<Section>("general");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [name, setName] = useState(workspace.name);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const id = workspace.id;
  const owner = settings?.workspace.role === "OWNER";
  const activeSection = !owner && section === "invitations" ? "general" : section;
  const loadAccessError = useEffectEvent((status: number) => onAccessError?.(status));
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<Settings>(`teams?${new URLSearchParams({ workspaceId: id })}`, "GET", undefined, controller.signal).then((data) => {
      if (!controller.signal.aborted) { setSettings(data); setName(data.workspace.name); setLoadError(""); }
    }).catch((problem) => {
      if (controller.signal.aborted) return;
      if (problem instanceof WorkspaceRequestError && [401, 403, 404].includes(problem.status)) {
        setSettings(null);
        loadAccessError(problem.status);
      }
      setLoadError(problem instanceof Error ? problem.message : "Could not load workspace settings.");
    });
    return () => controller.abort();
  }, [id, revision]);

  async function mutate(path: string, method: string, data: object, message: string, options: { exit?: boolean; insideDialog?: boolean } = {}) {
    if (mutation.current) return false;
    mutation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const reply = await teamRequest<{ acceptedByProvider?: boolean }>(path, method, { workspaceId: id, ...data });
      setNotice(reply.acceptedByProvider === false ? "Invitation is pending. Brevo did not accept the email. Resend it after the cooldown." : message);
      if (options.exit) exited();
      else {
        if (path === "teams") { onDirty?.(false); changed(); }
        setRevision((value) => value + 1);
      }
      return true;
    } catch (problem) {
      if (problem instanceof WorkspaceRequestError && [401, 403, 404].includes(problem.status)) onAccessError?.(problem.status);
      if (options.insideDialog) throw problem;
      setError(problem instanceof Error ? problem.message : "Could not update the workspace.");
      return false;
    } finally { mutation.current = false; setBusy(false); }
  }

  return <section aria-labelledby="team-settings-heading" className={embedded ? "dp-workpage" : "mx-auto max-w-4xl space-y-3 pb-3"}>
    <header className="space-y-1 border-b border-line pb-3">
      <h1 id="team-settings-heading" className="studio-page-title">Workspace settings</h1>
      <p className="wrap-anywhere text-secondary">{workspace.name} · {roleName[settings?.workspace.role ?? workspace.role]}</p>
    </header>
    {loadError && <Notice tone="error" action={<Button onClick={() => { setLoadError(""); setRevision((value) => value + 1); }}>Retry</Button>}>{loadError}</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {notice && <Notice tone="success">{notice}</Notice>}
    {!settings && !loadError && <LoadingState>Loading workspace settings…</LoadingState>}
    {settings && <div className={embedded ? "dp-workgrid" : ""}>
      {embedded ? <nav className="dp-worknav dp-settings-nav" aria-label="Workspace settings sections">
        {sections.filter(([key]) => owner || key !== "invitations").map(([key, label]) =>
          <button key={key} type="button" className="studio-nav-item" aria-current={activeSection === key ? "page" : undefined}
            id={`team-settings-tab-${key}`} aria-controls={`team-settings-panel-${key}`} onClick={() => setSection(key)}>{label}</button>)}
      </nav> : <div className="border-b border-line"><Tabs label="Workspace settings sections" group="team-settings" items={sections.filter(([key]) => owner || key !== "invitations")}
        value={activeSection} onChange={setSection} /></div>}
      <div className={embedded ? "dp-workpane dp-settings-body" : ""}>
      <TabPanel group="team-settings" id="general" active={activeSection === "general"} className="space-y-5 py-1">
        <div className="space-y-2">
          <h2 className="studio-section-title">General information</h2>
          {owner ? <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault(); void mutate("teams", "PATCH", { name }, "Workspace name saved.");
          }}>
            <label className="w-full min-w-0 sm:max-w-xs">Workspace name<input className="studio-control mt-1 block w-full"
              value={name} onChange={(event) => { setName(event.target.value); onDirty?.(event.target.value.trim() !== settings.workspace.name); }} required maxLength={100} disabled={busy} /></label>
            <Button type="submit" disabled={busy || !name.trim() || name.trim() === settings.workspace.name}>Save name</Button>
          </form> : <p className="text-secondary">You have {roleName[settings.workspace.role].toLowerCase()} access to this team.</p>}
        </div>
        <div className="space-y-2 border-t border-line pt-3">
          <h2 className="studio-section-title">{owner ? "Delete workspace" : "Leave workspace"}</h2>
          <p className="text-secondary">{owner ? "Permanently remove this team and its shared resources." : "Remove your access to this team's resources."}</p>
          <ConfirmButton disabled={busy} title={owner ? "Delete team workspace?" : "Leave team workspace?"}
            description={owner ? "This permanently deletes the team's projects, collections, saved requests and collaboration history. Your temporary draft will also be discarded." : "Your temporary draft will be discarded. You will need a new invitation to rejoin this team."}
            onConfirm={() => mutate(owner ? "teams" : "members", "DELETE", {}, "", { exit: true })}>{owner ? "Delete workspace" : "Leave workspace"}</ConfirmButton>
        </div>
      </TabPanel>
      <TabPanel group="team-settings" id="members" active={activeSection === "members"} className="space-y-3 py-1">
        <h2 className="studio-section-title">Members</h2>
        {settings.members.length === 0 && <EmptyState compact title="No members to display">Members with access to this workspace will appear here.</EmptyState>}
        <ul aria-label="Current members" className="divide-y divide-line border-y border-line">
          {settings.members.map(({ user, role }) => <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 wrap-anywhere"><p className="font-medium">{user.name}</p><p className="text-xs text-secondary">{user.email} · Active</p></div>
            <div className="flex items-center gap-2">
              {owner && role !== "OWNER" ? <>
                <Dropdown<InvitedRole> value={role} options={assignableRoles} label={`Role for ${user.name}`} disabled={busy}
                  onChange={(nextRole) => { if (nextRole !== role) void mutate("members", "PATCH", { memberId: user.id, role: nextRole }, "Member role updated."); }} />
                <ConfirmButton disabled={busy} title={`Remove ${user.name}?`} description="The member will immediately lose access to this team's shared resources."
                  onConfirm={() => mutate("members", "DELETE", { memberId: user.id }, "Member removed.")}>Remove</ConfirmButton>
              </> : <StatusBadge>{roleName[role]}</StatusBadge>}
            </div>
          </li>)}
        </ul>
        {owner && <Button onClick={() => setSection("invitations")}>Manage invitations</Button>}
      </TabPanel>
      {owner && <TabPanel group="team-settings" id="invitations" active={activeSection === "invitations"} className="space-y-3 py-1">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="studio-section-title">Pending invitations</h2>
          <InviteDialog invite={(email, role) => mutate("invitations", "POST", { email, role }, "Brevo accepted the invitation email. Delivery is unconfirmed.", { insideDialog: true })} /></div>
        {settings.invitations.length === 0 ? <EmptyState compact title="No pending invitations">Invite a developer to give them editor or viewer access.</EmptyState> : <ul className="divide-y divide-line border-y border-line">
          {settings.invitations.map((invitation) => <li key={invitation.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 wrap-anywhere"><p className="font-medium">{invitation.email}</p>
              <p className="text-xs text-secondary">{roleName[invitation.role]} · Expires {formatTime(invitation.expiresAt)}</p></div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => mutate("invitations", "PATCH", { invitationId: invitation.id }, "Brevo accepted the new invitation email. Delivery is unconfirmed.")}>Resend</Button>
              <ConfirmButton disabled={busy} title="Cancel invitation?" description="The recipient will no longer be able to accept this invitation link."
                onConfirm={() => mutate("invitations", "DELETE", { invitationId: invitation.id }, "Invitation cancelled.")}>Cancel invitation</ConfirmButton>
            </div>
          </li>)}
        </ul>}
      </TabPanel>}
      <TabPanel group="team-settings" id="activity" active={activeSection === "activity"} className="space-y-3 py-1">
        <h2 className="studio-section-title">Recent activity</h2>
        {activeSection === "activity" && <TeamActivity key={revision} workspaceId={id} />}
      </TabPanel>
      </div>
    </div>}
  </section>;
}
