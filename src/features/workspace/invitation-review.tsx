/** Purpose: Reviews an invitation and requires an explicit action to join the team. */

"use client";

import Link from "next/link";
import { withWorkbenchReturn } from "@/features/account/workbench-return";
import { useEffect, useState } from "react";
import { accountError, sendAccountRequest } from "@/features/account/account-client";
import { Button } from "@/features/playground/workspace-controls";
import { teamRequest } from "./team-client";
import type { InvitedRole } from "./team-data";

type Invitation = { workspaceName: string; role: InvitedRole };

export function WorkspaceInvitationReview({ signedIn, verified, workbench = false }: { signedIn: boolean; verified: boolean; workbench?: boolean }) {
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
        if (token) {
          await teamRequest("invitation-context", "POST", { token }, controller.signal);
          if (controller.signal.aborted) return;
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }
        if (verified) {
          const review = await teamRequest<Invitation>("invitation-context", "GET", undefined, controller.signal);
          if (!controller.signal.aborted) setInvitation(review);
        }
      } catch (problem) {
        if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : "Could not review the invitation.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [verified]);

  async function finish(action: "PATCH" | "DELETE" | "sign-out") {
    setPending(true);
    setError("");
    try {
      if (action === "sign-out") {
        const response = await sendAccountRequest("logout");
        if (!response.ok) throw new Error(await accountError(response));
        window.location.replace(withWorkbenchReturn("/login", workbench));
        return;
      }
      const workspace = await teamRequest<{ id?: string }>("invitation-context", action);
      const destination = workbench ? "/workbench" : "/";
      window.location.replace(workspace.id ? `${destination}?workspace=${encodeURIComponent(workspace.id)}` : destination);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not complete the invitation action.");
      setPending(false);
    }
  }

  return <div className="space-y-4">
    {loading && <p role="status" className="text-secondary">Loading invitation…</p>}
    {error && <p role="alert" className="text-negative">{error}</p>}
    {!loading && <>
      {invitation && <p className="wrap-anywhere text-secondary">Join <strong className="text-foreground">{invitation.workspaceName}</strong> as {invitation.role === "EDITOR" ? "an Editor" : "a Viewer"}.</p>}
      {!signedIn && <p className="text-secondary">Sign in or create an account with the email address that received the invitation.</p>}
      {signedIn && !verified && <p className="text-secondary">Verify your email before accepting the invitation.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {invitation && <Button variant="primary" disabled={pending} onClick={() => finish("PATCH")}>{pending ? "Working…" : "Accept invitation"}</Button>}
        {!signedIn && <><Link className="studio-primary" href={withWorkbenchReturn("/login", workbench)} prefetch={false}>Sign in</Link><Link className="studio-button" href={withWorkbenchReturn("/signup", workbench)} prefetch={false}>Create account</Link></>}
        {signedIn && !verified && <Link className="studio-primary" href={withWorkbenchReturn("/verify-email", workbench)} prefetch={false}>Verify email</Link>}
        {signedIn && !invitation && <Button disabled={pending} onClick={() => finish("sign-out")}>Switch account</Button>}
        <Button disabled={pending} onClick={() => finish("DELETE")}>Dismiss</Button>
      </div>
    </>}
  </div>;
}
