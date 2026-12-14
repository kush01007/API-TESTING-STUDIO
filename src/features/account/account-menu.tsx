/** Purpose: Displays the current account and revokes its session on logout. */

import { ChevronDown, LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/features/playground/workspace-controls";
import { WorkspaceTooltip } from "@/features/playground/workspace-tooltip";
import { ActionMenu } from "@/features/workbench/action-menu";
import type { AccountIdentity } from "@/lib/auth";
import { accountError, studioJsonHeaders } from "./account-client";
import { withWorkbenchReturn } from "./workbench-return";
import { AccountAvatar, accountInitials } from "./account-avatar";

export function AccountMenu({ user, beforeLeave, openSettings, workbench }: {
  user: AccountIdentity; beforeLeave?: () => boolean; openSettings?: () => void;
  workbench?: { openWorkspaceSettings: () => void; createWorkspace: () => void; reportError: (message: string) => void };
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const tipId = useId();
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const details = menu.current;
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) details.open = false;
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  async function logout() {
    if (pending || beforeLeave?.() === false) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", headers: studioJsonHeaders });
      if (response.ok) { window.location.replace(withWorkbenchReturn("/login", Boolean(openSettings))); return; }
      (workbench?.reportError ?? setError)(await accountError(response));
    } catch {
      (workbench?.reportError ?? setError)("Could not contact the studio. Try again.");
    }
    setPending(false);
  }

  if (openSettings && workbench) return <ActionMenu label={`${user.name} account menu`} className="dp-account-menu"
    triggerText={accountInitials(user.name)} tooltipText={`${user.name} · ${user.email}`}
    actions={[
      { label: "Account settings", run: openSettings },
      { label: "Workspace settings", run: workbench.openWorkspaceSettings },
      { label: "Create team workspace", run: workbench.createWorkspace },
      { label: pending ? "Signing out…" : "Sign out", separator: true, disabled: pending, run: logout },
    ]} />;

  return <details ref={menu} className="relative shrink-0" onToggle={(event) => setExpanded(event.currentTarget.open)} onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={(event) => {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.currentTarget.open = false;
    event.currentTarget.querySelector("summary")?.focus();
  }}>
    <summary ref={summary} aria-label="Account" aria-describedby={expanded ? undefined : tipId} className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-md px-1.5 transition-colors duration-150 hover:bg-hover motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
      <AccountAvatar name={user.name} className="size-7 text-xs" />
      <ChevronDown size={14} className="hidden text-secondary sm:block" aria-hidden="true" />
    </summary>
    {expanded ? null : <WorkspaceTooltip anchor={summary} id={tipId} text="Account menu" />}
    <div className="studio-menu absolute right-0 top-full z-30 mt-1.5 w-60 max-w-[85vw]">
      <div className="mb-1 flex min-w-0 items-center gap-2.5 border-b border-line px-2.5 py-2.5">
        <AccountAvatar name={user.name} className="size-7 text-xs" />
        <div className="min-w-0">
          <p className="wrap-anywhere font-semibold">{user.name}</p>
          <p className="wrap-anywhere text-xs text-secondary">{user.email}</p>
        </div>
      </div>
      {openSettings ? <Button variant="quiet" className="min-h-8 w-full justify-start gap-2 border-0 px-2.5 hover:bg-hover" onClick={() => {
        if (menu.current) menu.current.open = false;
        openSettings();
      }}><Settings size={14} className="text-secondary" aria-hidden="true" /> Account settings</Button> : <Link className="flex min-h-8 items-center gap-2 rounded-md px-2.5 font-medium hover:bg-hover" href="/account" onNavigate={(event) => { if (beforeLeave?.() === false) event.preventDefault(); }}>
        <Settings size={14} className="text-secondary" aria-hidden="true" /> Account settings
      </Link>}
      <Button variant="quiet" className="min-h-8 w-full justify-start gap-2 border-0 px-2.5 text-foreground hover:bg-hover" disabled={pending} onClick={logout}>
        <LogOut size={14} className="text-secondary" aria-hidden="true" />{pending ? "Signing out…" : "Sign out"}
      </Button>
      {error && <p role="alert" className="mt-2 text-xs text-negative">{error}</p>}
    </div>
  </details>;
}
