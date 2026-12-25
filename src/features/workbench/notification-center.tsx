/** Purpose: Shows the member’s unread count, recent notifications and searchable workspace history. */

import { useEffect, useRef, useState } from "react";
import { Activity, Bell, CalendarClock, Check, CircleAlert, Mail, Shield, Users, Workflow } from "lucide-react";
import { Button, Dropdown, LoadingState, Notice } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import { alertKinds, notificationText, relativeTime, severities, type AlertEvent } from "@/features/workspace/notification-data";
import { Blank, SearchField } from "./controls";

type Props = { workspaceId: string; workspaceName?: string; open: (event: AlertEvent) => void; history?: () => void };
type Inbox = { items: AlertEvent[]; unread: number; more: boolean };
const updated = "studio:notification-read";

export function NotificationBell(props: Props) {
  const [count, setCount] = useState<number>();
  const [visible, setVisible] = useState(false);
  const popover = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { workspaceId } = props;
  useEffect(() => {
    let request: AbortController | undefined;
    function refresh() {
      if (document.hidden) return;
      request?.abort();
      request = new AbortController();
      const signal = request.signal;
      teamRequest<{ unread: number }>("notifications?count", "GET", undefined, signal, workspaceId)
        .then(({ unread }) => { if (!signal.aborted) setCount(unread); })
        .catch(() => { if (!signal.aborted) setCount(undefined); });
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(updated, refresh);
    return () => { request?.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", refresh); window.removeEventListener(updated, refresh); };
  }, [workspaceId]);
  function close() { popover.current?.hidePopover(); trigger.current?.focus(); }
  return <>
    <button type="button" ref={trigger} className="dp-notification-bell" aria-label={count ? "Notifications, " + count + " unread" : "Notifications"}
      aria-expanded={visible} popoverTarget="dp-notifications" title="Notifications"><Bell size={16} />{Boolean(count) && <span>{count! > 99 ? "99+" : count}</span>}</button>
    <div ref={popover} popover="auto" id="dp-notifications" aria-label="Recent notifications" role="dialog"
      onToggle={(event) => setVisible(event.currentTarget.matches(":popover-open"))}>
      {visible && <NotificationCenter {...props} open={(event) => { close(); props.open(event); }} history={() => { close(); props.history?.(); }} />}
    </div>
  </>;
}

export function NotificationCenter({ workspaceId, workspaceName, open, history }: Props) {
  const [inbox, setInbox] = useState<Inbox>();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [severity, setSeverity] = useState("");
  const [unread, setUnread] = useState(false);
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const recent = Boolean(history);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query, kind, severity, page: String(page) });
    if (recent) params.set("recent", "1");
    if (unread) params.set("unread", "1");
    const timer = setTimeout(() => {
      teamRequest<Inbox>("notifications?" + params, "GET", undefined, controller.signal, workspaceId).then((value) => {
        if (!controller.signal.aborted) {
          setInbox(value); setError("");
          if (!value.items.length && page > 1) setPage(page - 1);
        }
      }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    }, query ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [workspaceId, recent, query, kind, severity, unread, revision, page]);
  async function mark(action: string, id?: string) {
    if (busy) return;
    setBusy(true);
    try {
      await teamRequest("notifications", "POST", { action, id }, undefined, workspaceId);
      window.dispatchEvent(new Event(updated));
      refresh((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update read state."); }
    finally { setBusy(false); }
  }
  return <section className="dp-workpane dp-inbox" aria-label="Notification history">
    <div className="dp-pane-heading"><div><h2>Notifications</h2><p>{inbox ? inbox.unread + " unread" : "Workspace history"}</p></div>
      <Button disabled={busy || !inbox?.unread} onClick={() => void mark("readAll")}>Mark all as read</Button></div>
    <div className="dp-pane-toolbar dp-inbox-filters">
      {["All", "Unread"].map((label) => <Button key={label} variant="quiet" aria-pressed={unread === (label === "Unread")}
        onClick={() => { setUnread(label === "Unread"); setPage(1); }}>{label}</Button>)}
      {!recent && <>
        <SearchField label="Find notifications" value={query} onChange={(value) => { setQuery(value); setPage(1); }} />
        <Dropdown label="Severity" value={severity} options={[{ value: "", label: "All severities" }, ...severities.map((value) => ({ value, label: value }))]}
          onChange={(value) => { setSeverity(value); setPage(1); }} />
        <Dropdown label="Event type" value={kind} options={[{ value: "", label: "All events" }, ...Object.entries(alertKinds).map(([value, label]) => ({ value, label }))]}
          onChange={(value) => { setKind(value); setPage(1); }} />
      </>}
    </div>
    {error && <Notice tone="error" action={<Button onClick={() => refresh((value) => value + 1)}>Retry</Button>}>{error}</Notice>}
    {!inbox && !error && <LoadingState>Loading notifications…</LoadingState>}
    {inbox && !inbox.items.length && <Blank icon={<Bell size={18} />} title={query || kind || severity || unread ? "No matching notifications" : "No notifications yet"}>
      {query || kind || severity || unread ? "Change the search or filters." : "Workspace activity and execution alerts appear here."}</Blank>}
    <div className="dp-inbox-list">{inbox?.items.map((event) => {
      const content = notificationText(event, workspaceName ?? "This workspace");
      const Icon = event.kind === "invitation" ? Mail : event.kind === "membership" ? Users : event.kind === "recovery" ? Check
        : event.kind === "scheduled" ? CalendarClock : event.kind === "workflow" ? Workflow : event.kind === "certificate" ? Shield
          : event.kind === "test" ? Bell : event.severity === "critical" ? CircleAlert : Activity;
      return <div className="dp-inbox-row" key={event.id} data-unread={!event.readAt}>
        <Icon size={17} aria-hidden="true" />
        <button type="button" className="dp-inbox-item" onClick={async () => { if (!event.readAt) await mark("read", event.id); open(event); }}>
          <strong>{content.title}</strong><span>{content.description}</span>
          <small><time dateTime={event.createdAt} title={new Date(event.createdAt).toLocaleString()}>{relativeTime(event.createdAt, now)}</time>
            {!recent && <> · {event.severity} · {event.historyId ? "History" : ["scheduled", "blocked"].includes(event.kind) ? "Schedules" : event.projectId ? "Monitoring" : "Settings"}</>}</small>
        </button>
        <Button variant="quiet" disabled={busy} aria-label={(event.readAt ? "Mark unread " : "Mark read ") + content.title}
          onClick={() => void mark(event.readAt ? "unread" : "read", event.id)}>{event.readAt ? "Mark unread" : "Mark read"}</Button>
      </div>;
    })}</div>
    {history ? <Button onClick={history}>View all notifications</Button> : (page > 1 || inbox?.more) && <div className="dp-actions">
      <Button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous page</Button>
      <Button disabled={!inbox?.more} onClick={() => setPage(page + 1)}>Next page</Button></div>}
  </section>;
}
