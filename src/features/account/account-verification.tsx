/** Purpose: Guides pending accounts and independently confirms verification links. */

"use client";

import { ArrowRight, CircleCheck, Clock3, Link2Off, LogOut, Mail, MailCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/features/playground/workspace-controls";
import { AccountFeedback, AccountPasswordInput, accountInputStyle, accountPrimaryStyle, performAccountAction, useAccountAction } from "./account-actions";
import { accountError, sendAccountRequest } from "./account-client";
import { AccountFrame } from "./account-frame";
import { validateEmail } from "./account-input";
import { clearLink, subscribeToLink, tokenFromLink } from "./account-link";
import { watchEmailVerification } from "./verification-poll";

import { withWorkbenchReturn } from "./workbench-return";

const linkStyle = "font-medium text-accent-ink hover:underline";
type WaitingAccount = { email: string; emailVerified: boolean; canCorrectEmail: boolean; cooldownSeconds: number };

export function VerifyEmail({ user, emailEnabled, workbench = false }: { user: WaitingAccount | null; emailEnabled: boolean; workbench?: boolean }) {
  const hasLegacyLink = useSyncExternalStore(subscribeToLink, () => Boolean(tokenFromLink()), () => false);
  if (hasLegacyLink) return <VerificationConfirmation signedIn={Boolean(user)} workbench={workbench} />;
  if (!user) return <AccountFrame title="Verify your email" icon={<Mail size={21} />}
    description="Open the link from your verification email or sign in to request another.">
    <Link href={withWorkbenchReturn("/login", workbench)} className={`mt-6 inline-block ${linkStyle}`}>Sign in</Link>
  </AccountFrame>;
  if (user.emailVerified) return <VerificationResult result="verified" signedIn workbench={workbench} />;
  return <VerificationWaiting user={user} emailEnabled={emailEnabled} workbench={workbench} />;
}

function VerificationWaiting({ user, emailEnabled, workbench }: { user: WaitingAccount; emailEnabled: boolean; workbench: boolean }) {
  const resend = useAccountAction();
  const correction = useAccountAction();
  const logout = useAccountAction();
  const [email, setEmail] = useState(user.email);
  const [cooldown, setCooldown] = useState(user.cooldownSeconds);
  const [correcting, setCorrecting] = useState(false);

  useEffect(() => watchEmailVerification((destination) => window.location.replace(destination === "/" && workbench ? "/workbench" : withWorkbenchReturn(destination, workbench))), [workbench]);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  function requestEmail() {
    void resend.run(async () => {
      const response = await sendAccountRequest("resend-verification");
      if (response.status === 401) { window.location.replace(withWorkbenchReturn("/login", workbench)); return; }
      const seconds = Number(response.headers.get("Retry-After"));
      if (seconds > 0) setCooldown(seconds);
      if (!response.ok) throw new Error(await accountError(response));
      const data = await response.json() as { message: string; cooldownSeconds: number };
      setCooldown(data.cooldownSeconds);
      return data.message;
    });
  }

  function submitCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = validateEmail(fields.get("email"));
    if (!next.ok) { correction.setError(next.message); return; }
    void correction.run(async () => {
      const response = await performAccountAction("correct-email", { email: next.value, password: fields.get("password") });
      const data = await response.json() as { email: string; message: string; cooldownSeconds: number };
      setEmail(data.email);
      setCooldown(data.cooldownSeconds);
      setCorrecting(false);
      return data.message;
    });
  }

  return <AccountFrame title="Check your inbox" icon={<MailCheck size={21} />}
    description="Open your verification email to confirm this address and unlock your workspace.">
    <div className="mt-5 border-y border-line px-0.5 py-3">
      <p className="text-xs text-secondary">Email address</p>
      <p className="mt-1 wrap-anywhere font-medium">{email}</p>
    </div>
    <p className="mt-3 text-sm leading-relaxed text-secondary">Open the link from any browser that can reach the studio. Your workspace opens here once you confirm.</p>
    {!emailEnabled && <p role="status" className="mt-3 text-secondary">Email delivery is currently unavailable. Contact the studio administrator.</p>}
    <Button variant="primary" className={`${accountPrimaryStyle} mt-5 w-full`} disabled={resend.pending || cooldown > 0 || !emailEnabled || correction.pending} onClick={requestEmail}>
      {resend.pending ? "Requesting email…" : cooldown > 0 ? `Resend available in ${cooldown}s` : "Resend verification email"}
    </Button>
    <AccountFeedback {...resend} />
    {user.canCorrectEmail && emailEnabled && <div className="mt-4">
      <button type="button" className={`cursor-pointer ${linkStyle}`} aria-expanded={correcting} aria-controls="correct-verification-email"
        onClick={() => setCorrecting(!correcting)}>{correcting ? "Cancel email correction" : "Entered the wrong email?"}</button>
      {correcting && <form id="correct-verification-email" className="mt-3 border-t border-line pt-4" onSubmit={submitCorrection}>
        <fieldset className="space-y-3" disabled={correction.pending}>
          <label className="block font-medium">New email address
            <input className={`${accountInputStyle} mt-1 block w-full`} type="email" name="email" required maxLength={320} />
          </label>
          <AccountPasswordInput name="password" label="Current password" />
          <Button type="submit" className="min-h-9">{correction.pending ? "Updating email…" : "Update email and send link"}</Button>
        </fieldset>
      </form>}
    </div>}
    <AccountFeedback {...correction} />
    <div className="mt-5 border-t border-line pt-3">
      <Button variant="quiet" className="min-h-9" disabled={logout.pending} onClick={() => {
        void logout.run(async () => { await performAccountAction("logout"); window.location.replace(withWorkbenchReturn("/login", workbench)); });
      }}><LogOut size={15} aria-hidden="true" />{logout.pending ? "Signing out…" : "Sign out"}</Button>
      <AccountFeedback {...logout} />
    </div>
  </AccountFrame>;
}

type Result = "verified" | "expired" | "invalid";

function VerificationResult({ result, signedIn, workbench }: { result: Result; signedIn: boolean; workbench: boolean }) {
  if (result === "verified") return <AccountFrame title="Email verified" icon={<CircleCheck size={21} />}
    description={signedIn ? "Your email has been confirmed." : "Your email has been confirmed. You can return to the browser where you signed up."}>
    <Link href={signedIn ? workbench ? "/workbench" : "/" : withWorkbenchReturn("/login", workbench)} prefetch={false} className={`studio-primary ${accountPrimaryStyle} mt-6 inline-flex w-full hover:bg-action`}>
      {signedIn ? "Open studio" : "Go to sign in"}<ArrowRight size={15} aria-hidden="true" />
    </Link>
  </AccountFrame>;
  return <AccountFrame title={result === "expired" ? "Verification link expired" : "Verification link unavailable"}
    icon={result === "expired" ? <Clock3 size={21} /> : <Link2Off size={21} />}
    description={result === "expired" ? "Verification links expire after 24 hours. Request a fresh link from the studio."
      : "This link is invalid or has already been used. Open the studio to check your account or request a new link."}>
    <Link href={withWorkbenchReturn(signedIn ? "/verify-email" : "/login", workbench)} className="studio-button mt-6 inline-flex min-h-10 w-full">
      {signedIn ? "Back to verification" : "Sign in to continue"}
    </Link>
  </AccountFrame>;
}

export function VerificationConfirmation({ signedIn, workbench = false }: { signedIn: boolean; workbench?: boolean }) {
  const action = useAccountAction();
  const { setError } = action;
  const form = useRef<HTMLFormElement>(null);
  const [result, setResult] = useState<Result>();
  const hasLink = useSyncExternalStore(subscribeToLink, () => Boolean(tokenFromLink()), () => false);
  const hydrated = useSyncExternalStore(() => () => {}, () => true, () => false);
  useEffect(() => subscribeToLink(() => {
    // A replacement link can reuse this page with only a different fragment.
    form.current?.reset();
    setResult(undefined);
    setError("");
  }), [setError]);
  if (result || (hydrated && !hasLink)) return <VerificationResult result={result ?? "invalid"} signedIn={signedIn} workbench={workbench} />;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = tokenFromLink();
    if (!token) { setResult("invalid"); return; }
    const password = new FormData(event.currentTarget).get("password");
    void action.run(async () => {
      const response = await sendAccountRequest("verify-email", { token, password });
      if (tokenFromLink() !== token) return;
      if (response.ok || response.status === 410 || response.status === 422) {
        clearLink();
        setResult(response.ok ? "verified" : response.status === 410 ? "expired" : "invalid");
        return;
      }
      throw new Error(await accountError(response));
    });
  }

  return <AccountFrame title="Confirm your email" icon={<MailCheck size={21} />}
    description="Verify the address associated with your API Testing Studio account.">
    <form ref={form} className="mt-5" onSubmit={submit}>
      <fieldset className="space-y-4" disabled={!hasLink || action.pending}>
        <AccountPasswordInput name="password" label="Account password" required={!signedIn}
          hint={signedIn ? "Use the password for this account if your current session belongs to a different account."
            : "Enter the password you chose when you signed up."} />
        <Button variant="primary" type="submit" className={`${accountPrimaryStyle} w-full`}>{action.pending ? "Verifying…" : "Verify email"}</Button>
      </fieldset>
    </form>
    <AccountFeedback {...action} />
    {!signedIn && <p className="mt-4 text-xs text-secondary">Created your account with Google? <Link href={withWorkbenchReturn("/login", workbench)} className={linkStyle}>Sign in with Google</Link> and reopen this link.</p>}
  </AccountFrame>;
}
