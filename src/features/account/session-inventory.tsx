/** Purpose: Shows owned account sessions and safely revokes other browser sessions. */

import { useEffect, useRef, useState } from "react";
import { Button, ConfirmButton, LoadingState, Notice, StatusBadge } from "@/features/playground/workspace-controls";
import { accountError, sendAccountRequest, studioClientHeaders } from "./account-client";

type Session = { id: string; createdAt: string; expiresAt: string; userAgent?: string; current: boolean };
const time = (value: string) => new Date(value).toLocaleString();

export function SessionInventory() {
  const [sessions, setSessions] = useState<Session[]>();
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string>();
  const revoking = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/sessions", { signal: controller.signal, headers: studioClientHeaders() }).then(async (response) => {
      if (!response.ok) throw new Error(await accountError(response));
      const data = await response.json() as { sessions: Session[] };
      if (!controller.signal.aborted) { setSessions(data.sessions); setError(""); }
    }).catch((error) => { if (!controller.signal.aborted) { setSessions(undefined); setError(error.message); } });
    return () => controller.abort();
  }, [reload]);

  async function revoke(id: string) {
    if (revoking.current) return;
    revoking.current = true;
    setBusy(id);
    setError("");
    setNotice("");
    try {
      const response = await sendAccountRequest("sessions", { id }, "DELETE");
      if (!response.ok) throw new Error(await accountError(response));
      setSessions((rows) => rows?.filter((row) => row.id !== id));
      setNotice("Session revoked.");
    } catch (error) { setError(error instanceof Error ? error.message : "Could not revoke the session."); }
    finally { setBusy(undefined); revoking.current = false; }
  }

  return <div className="space-y-2">
    <div className="dp-pane-toolbar"><h3>Active sessions</h3><Button disabled={Boolean(busy)} onClick={() => setReload((value) => value + 1)}>Refresh sessions</Button></div>
    {!sessions && !error && <LoadingState>Loading sessions…</LoadingState>}
    {error && <Notice tone="error" action={<Button onClick={() => setReload((value) => value + 1)}>Retry</Button>}>{error}</Notice>}
    {notice && <Notice tone="success">{notice}</Notice>}
    {sessions && <section className="rounded border border-line" aria-label="Active sessions">
      <ul className="divide-y divide-line">
        {sessions.map((session) => <li key={session.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-3 py-2">
          <div className="min-w-0">
            <strong className="font-medium">{session.userAgent ?? "Browser details unavailable"}</strong>
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-secondary">
              <div><dt className="inline">Signed in </dt><dd className="inline"><time dateTime={session.createdAt}>{time(session.createdAt)}</time></dd></div>
              <div><dt className="inline">Expires </dt><dd className="inline"><time dateTime={session.expiresAt}>{time(session.expiresAt)}</time></dd></div>
            </dl>
          </div>
          {session.current ? <StatusBadge>This session</StatusBadge> : <ConfirmButton disabled={Boolean(busy)} title="Revoke this session?"
            description="The other browser will need to sign in again." onConfirm={() => void revoke(session.id)}>{busy === session.id ? "Revoking…" : "Revoke"}</ConfirmButton>}
        </li>)}
      </ul>
    </section>}
  </div>;
}
