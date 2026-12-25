/** Purpose: Manages notification preferences, scoped rules and authorized delivery channels. */

import { useEffect, useState, type FormEvent } from "react";
import { Button, Notice, LoadingState } from "@/features/playground/workspace-controls";
import { alertKinds, channels, severities, type AlertSettings, type AlertRule, type Channel, type AlertTarget } from "@/features/workspace/notification-data";
import { teamRequest } from "@/features/workspace/team-client";
import { Dialog } from "./controls";

type Editor = { type: "rule"; item?: AlertRule } | { type: "channel"; item?: Channel };
const minute = (value: string) => value ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null;
const clock = (value: number | null) => value == null ? "" : [Math.floor(value / 60), value % 60].map((n) => String(n).padStart(2, "0")).join(":");
const label = (kind: string) => alertKinds[kind as keyof typeof alertKinds] ?? kind;
const duration = (value?: string | null) => value ? Math.max(0, Math.ceil((+new Date(value) - Date.now()) / 60000)) : 0;
const problem = (error: unknown) => error instanceof Error ? error.message : "Notification settings are unavailable.";

function AlertForm({ settings, editor, target, save, busy }: { settings: AlertSettings; editor: Editor; target?: AlertTarget;
  save: (data: Record<string, unknown>) => void; busy: boolean }) {
  const rule = editor.type === "rule" ? editor.item : undefined;
  const channel = editor.type === "channel" ? editor.item : undefined;
  const [project, setProject] = useState(rule?.projectId ?? target?.projectId ?? "");
  const [kind, setKind] = useState(channel?.kind ?? "email");
  const [name, setName] = useState(editor.item?.name ?? target?.name ?? "");
  const [mute] = useState(() => duration(rule?.mutedUntil));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const base = { action: editor.type, id: editor.item?.id, revision: editor.item?.revision, name, enabled: form.has("enabled") };
    if (editor.type === "channel") save({ ...base, kind, confirm: form.has("confirm"), url: form.get("url"), token: form.get("token") });
    else save({ ...base, projectId: project || null, resourceId: form.get("resource") || null, kinds: form.getAll("kinds"),
      severity: form.get("severity"), threshold: Number(form.get("threshold")), cooldown: Number(form.get("cooldown")),
      mute: Number(form.get("mute")), recovery: form.has("recovery"), channelIds: form.getAll("destinations") });
  }
  return <form className="dp-schedule-dialog" onSubmit={submit}>
    <label className="dp-field">Name<input autoFocus className="studio-control" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></label>
    {editor.type === "channel" ? <>
      <label className="dp-field">Channel type<select className="studio-control" value={kind} disabled={Boolean(channel)} onChange={(e) => setKind(e.target.value)}>
        {channels.map((id) => <option key={id} value={id}>{id === "email" ? "Verified account email" : id === "slack" ? "Slack" : id === "discord" ? "Discord" : "Generic webhook"}</option>)}</select></label>
      {kind === "email" ? <p>Enable email in Personal preferences first. Delivery uses your verified account address.</p> : <>
        <label className="dp-field">Webhook URL<input className="studio-control" type="password" autoComplete="new-password" name="url" required={!channel}
          placeholder={channel ? "Leave blank to retain the saved URL" : "https://"} /></label>
        {kind === "webhook" && <label className="dp-field">Bearer token (optional)<input className="studio-control" name="token" type="password" autoComplete="new-password" /></label>}
      </>}
      <label className="dp-check"><input type="checkbox" name="confirm" required /> I authorize delivery to this destination.</label>
    </> : <>
      <div className="dp-config-grid">
        <label className="dp-field">Project<select className="studio-control" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">Entire workspace</option>{settings.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="dp-field">Resource<select className="studio-control" key={project} name="resource" defaultValue={rule?.resourceId ?? target?.id ?? ""}>
          <option value="">All resources</option>{settings.targets.filter((t) => t.projectId === project).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="dp-field">Minimum severity<select className="studio-control" name="severity" defaultValue={rule?.severity ?? "info"}>{severities.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label className="dp-field">Consecutive execution failures<input className="studio-control" name="threshold" type="number" min="1" max="10" defaultValue={rule?.threshold ?? 1} required /></label>
        <label className="dp-field">Cooldown (minutes)<input className="studio-control" name="cooldown" type="number" min="0" max="1440" defaultValue={rule?.cooldown ?? 30} required /></label>
        <label className="dp-field">Mute (minutes)<input className="studio-control" name="mute" type="number" min="0" max="43200" defaultValue={mute} required /></label>
      </div>
      <fieldset className="dp-alert-options"><legend>Events</legend>{Object.entries(alertKinds).filter(([id]) => id !== "recovery").map(([id, title]) =>
        <label key={id} className="dp-check"><input type="checkbox" name="kinds" value={id} defaultChecked={rule ? rule.kinds.includes(id) : ["downtime", "scheduled", "blocked"].includes(id)} />{title}</label>)}</fieldset>
      <label className="dp-check"><input type="checkbox" name="recovery" defaultChecked={rule?.recovery ?? true} />Notify on recovery after downtime</label>
      <fieldset className="dp-alert-options"><legend>Delivery channels</legend>{settings.destinations.map((c) =>
        <label className="dp-check" key={c.id}><input type="checkbox" name="destinations" value={c.id} defaultChecked={rule?.channelIds.includes(c.id)} />{c.name}{c.enabled ? "" : " (disabled)"}</label>)}</fieldset>
    </>}
    <label className="dp-check"><input type="checkbox" name="enabled" defaultChecked={editor.item?.enabled ?? editor.type === "rule"} />Enabled</label>
    <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : editor.type === "channel" ? "Save destination" : "Save rule"}</Button>
  </form>;
}

export function NotificationSettings({ workspaceId, target, clearTarget }: { workspaceId: string; target?: AlertTarget; clearTarget: () => void }) {
  const [settings, setSettings] = useState<AlertSettings>();
  const [editor, setEditor] = useState<Editor>();
  const [section, setSection] = useState(target ? "Workspace alert rules" : "Personal preferences");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<AlertSettings>("notifications?settings=1&page=" + page, "GET", undefined, controller.signal, workspaceId)
      .then((value) => { if (!controller.signal.aborted) setSettings(value); })
      .catch((cause) => { if (!controller.signal.aborted) setError(problem(cause)); });
    return () => controller.abort();
  }, [workspaceId, revision, page]);
  function close() { setEditor(undefined); setError(""); clearTarget(); }
  async function save(data: Record<string, unknown>) {
    if (busy) return;
    setBusy(true); setError(""); setNote("");
    try {
      await teamRequest("notifications", "POST", data, undefined, workspaceId);
      close(); refresh((value) => value + 1);
      setNote(data.action === "test" || data.action === "retry" ? "Delivery queued. Check Delivery history for the outcome." : "Notification settings saved.");
    } catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }
  const preferences = settings?.preferences;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  if (!settings || !preferences) return error ? <Notice tone="error" action={<Button onClick={() => refresh((n) => n + 1)}>Retry</Button>}>{error}</Notice> : <LoadingState>Loading notifications…</LoadingState>;
  const pages = ["Personal preferences", ...(settings.owner ? ["Workspace alert rules", "Delivery channels", "Delivery history"] : [])];
  const action = (name: string, item: AlertRule | Channel) => void save({ action: name, revision: item.revision, id: item.id });
  return <div className="dp-ci-stack dp-alert-settings">
    <div className="dp-actions" role="group" aria-label="Notification settings">{pages.map((id) =>
      <Button key={id} aria-pressed={section === id} onClick={() => { setSection(id); setNote(""); setError(""); }}>{id}</Button>)}</div>
    {!editor && error && <Notice tone="error">{error}</Notice>}{note && <Notice tone="success">{note}</Notice>}
    {section === pages[0] && <form key={preferences.snoozeUntil ?? "active"} className="dp-aligned-form" onSubmit={(event) => {
      event.preventDefault(); const form = new FormData(event.currentTarget);
      void save({ action: "preferences", enabled: form.has("enabled"), email: form.has("email"), timezone: form.get("timezone"),
        quietFrom: minute(String(form.get("start"))), quietTo: minute(String(form.get("end"))), snooze: Number(form.get("snooze")) });
    }}>
      <label><span>Receive notifications</span><input name="enabled" type="checkbox" defaultChecked={preferences.enabled} /></label>
      <label><span>Allow delivery to my verified email</span><input name="email" type="checkbox" defaultChecked={preferences.email} /></label>
      <label><span>Timezone</span><input className="studio-control" name="timezone" required defaultValue={preferences.timezone} /></label>
      <label><span>Quiet hours start</span><input className="studio-control" type="time" name="start" defaultValue={clock(preferences.quietFrom)} /></label>
      <label><span>Quiet hours end</span><input className="studio-control" type="time" name="end" defaultValue={clock(preferences.quietTo)} /></label>
      <label><span>Snooze (minutes)</span><input className="studio-control" type="number" min="0" max="43200" name="snooze" defaultValue={preferences.snoozeUntil ? Math.max(0, Math.ceil((+new Date(preferences.snoozeUntil) - now) / 60000)) : 0} /></label>
      <p>Quiet hours suppress non-critical alerts. Snooze suppresses all alerts. Enter 0 to end a snooze.</p>
      <Button type="submit" disabled={busy}>Save preferences</Button>
    </form>}
    {section === "Workspace alert rules" && settings.owner && <>
      <Button disabled={!settings.destinations.length} onClick={() => setEditor({ type: "rule" })}>Create rule</Button>
      {!settings.destinations.length && <p>Add a delivery channel first. In-app notifications are available by default.</p>}
      {settings.rules.map((row) => <div key={row.id} className="dp-alert-entry">
        <strong>{row.name} · {!row.enabled ? "Disabled" : row.mutedUntil && +new Date(row.mutedUntil) > now ? "Muted" : "Enabled"}</strong>
        <p>{row.kinds.map(label).join(", ")} · {row.severity} · {settings.targets.find((t) => t.id === row.resourceId)?.name ?? (row.resourceId ? "Unavailable resource" : settings.projects.find((p) => p.id === row.projectId)?.name ?? "Workspace")}</p>
        <small>{settings.destinations.filter((c) => row.channelIds.includes(c.id)).map((c) => c.name).join(", ") || "No active destinations"} · {row.lastEvent ? new Date(row.lastEvent).toLocaleString() : "No activity yet"}</small>
        <div className="dp-actions"><Button onClick={() => setEditor({ type: "rule", item: row })}>Edit rule</Button>
          <Button disabled={busy} onClick={() => action("duplicate", row)}>Duplicate</Button>
          <Button disabled={busy} onClick={() => { if (window.confirm("Delete this rule?")) action("deleteRule", row); }}>Delete rule</Button></div>
      </div>)}
    </>}
    {section === "Delivery channels" && settings.owner && <>
      <Button onClick={() => setEditor({ type: "channel" })}>Add destination</Button>
      {settings.destinations.map((row) => <div key={row.id} className="dp-alert-entry"><strong>{row.name} · {row.kind} · {row.enabled ? "Enabled" : "Disabled"}</strong>
        <div className="dp-actions"><Button onClick={() => setEditor({ type: "channel", item: row })}>Edit destination</Button>
          <Button disabled={!row.enabled || busy} onClick={() => action("test", row)}>Test delivery</Button>
          <Button disabled={busy} onClick={() => { if (window.confirm("Delete this destination?")) action("deleteChannel", row); }}>Delete destination</Button></div></div>)}
    </>}
    {section === "Delivery history" && settings.owner && <>
      <Button onClick={() => refresh((value) => value + 1)}>Refresh</Button>
      {!settings.deliveries.length && <p>Test a destination or enable a rule to see delivery attempts.</p>}
      {settings.deliveries.map((row) => <div key={row.id} className="dp-alert-entry"><strong>{row.label} · {row.state}</strong>
        <p>{label(row.event.kind)} · {row.event.title} · {row.attempts} attempts · {new Date(row.createdAt).toLocaleString()}</p>
        {row.reason && <small>{row.reason}</small>}{row.retryable && <Button disabled={busy} onClick={() => void save({ action: "retry", id: row.id })}>Retry delivery</Button>}</div>)}
      <div className="dp-actions"><Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous page</Button>
        <Button disabled={!settings.more} onClick={() => setPage(page + 1)}>Next page</Button></div>
    </>}
    {editor && <Dialog title={(editor.item ? "Edit " : "Create ") + (editor.type === "rule" ? "alert rule" : "destination")} close={close} locked={busy} restoreFocus>
      {error && <Notice tone="error">{error}</Notice>}<AlertForm settings={settings} editor={editor} target={target} save={save} busy={busy} /></Dialog>}
  </div>;
}
