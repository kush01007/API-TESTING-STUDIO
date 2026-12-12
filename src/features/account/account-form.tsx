/** Purpose: Presents themed platform account forms with validation and password visibility controls. */

"use client";

import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/features/playground/workspace-controls";
import { validateCredentials, validateSignup } from "./account-input";
import { accountError, beginGoogle, sendAccountRequest } from "./account-client";
import { AccountFrame } from "./account-frame";
import { AccountFeedback, accountInputStyle, accountPrimaryStyle } from "./account-actions";
import { withWorkbenchReturn } from "./workbench-return";
import { GoogleMark } from "./google-mark";

export function AccountForm({ signup = false, configured, googleEnabled, notice, workbench = false }: {
  signup?: boolean; configured: boolean; googleEnabled: boolean; notice?: string; workbench?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [openingGoogle, setOpeningGoogle] = useState(false);
  const [error, setError] = useState("");
  const action = signup ? "Create account" : "Sign in";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !configured) return;
    const input = Object.fromEntries(new FormData(event.currentTarget));
    const result = signup ? validateSignup(input) : validateCredentials(input);
    if (!result.ok) { setError(result.message); return; }
    setError("");
    setPending(true);
    try {
      const response = await sendAccountRequest(signup ? "signup" : "login", input);
      if (response.ok) { window.location.replace(workbench ? "/workbench" : "/"); return; }
      setError(await accountError(response));
    } catch {
      setError("Could not reach API Testing Studio. Try again.");
    }
    setPending(false);
  }

  async function google() {
    setError("");
    setOpeningGoogle(true);
    try { await beginGoogle("login", undefined, workbench); }
    catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not start Google sign-in.");
      setOpeningGoogle(false);
    }
  }

  return <AccountFrame title={signup ? "Create an account" : "Sign in"} split
    description={signup ? "Set up an account for your API testing workspace." : "Continue to your API testing workspace."}>
      {!configured && <p role="status" className="mt-4 text-negative">Enable workspace persistence and configure the database to use accounts.</p>}
      {notice && !error && <p role="status" className="mt-4 rounded-md border border-line bg-background px-3 py-2">{notice}</p>}
      <Button className="mt-6 min-h-10 w-full gap-2.5 transition-colors motion-reduce:transition-none" disabled={!googleEnabled || !configured || pending || openingGoogle} onClick={google}>
        <GoogleMark />
        {openingGoogle ? "Opening Google…" : "Continue with Google"}
      </Button>
      {configured && !googleEnabled && <p className="mt-1 text-xs text-secondary">Google sign-in is unavailable.</p>}
      <div className="my-5 flex items-center gap-3 text-xs text-secondary"><span className="h-px flex-1 bg-line" />or use your email<span className="h-px flex-1 bg-line" /></div>
      <form className="space-y-4" onSubmit={submit}>
        <fieldset disabled={pending || openingGoogle || !configured} className="min-w-0 space-y-4" aria-label={action}>
          {signup && <label className="block font-medium">Full name
            <input name="name" autoComplete="name" required maxLength={100} className={`${accountInputStyle} mt-1 block w-full`} />
          </label>}
          <label className="block font-medium">Email address
            <input name="email" type="email" autoComplete="username" required maxLength={320} className={`${accountInputStyle} mt-1 block w-full`} />
          </label>
          <div>
            <div className="flex flex-wrap justify-between gap-2">
              <label htmlFor="account-password" className="font-medium">Password</label>
              {!signup && <Link href="/forgot-password" className="text-accent-ink hover:underline">Forgot password?</Link>}
            </div>
            <div className="relative mt-1">
              <input id="account-password" name="password" type={visible ? "text" : "password"} className={`${accountInputStyle} w-full pr-10`}
                autoComplete={signup ? "new-password" : "current-password"} required maxLength={256}
                aria-describedby={signup ? "account-password-hint" : undefined} />
              <Button variant="quiet" className="absolute inset-y-0 right-0 px-3" onClick={() => setVisible(!visible)}
                aria-label={visible ? "Hide passwords" : "Show passwords"}>
                {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              </Button>
            </div>
            {signup && <p id="account-password-hint" className="mt-1 text-xs text-secondary">Use at least 15 characters. A passphrase works well.</p>}
          </div>
          {signup && <label className="block font-medium">Confirm password
            <input name="confirmPassword" type={visible ? "text" : "password"} required maxLength={256}
              autoComplete="new-password" className={`${accountInputStyle} mt-1 block w-full`} />
          </label>}
          <Button variant="primary" type="submit" className={`${accountPrimaryStyle} w-full`}>
            {pending ? (signup ? "Creating account…" : "Signing in…") : action}
          </Button>
        </fieldset>
        <AccountFeedback error={error} notice="" />
      </form>
      <p className="mt-5 border-t border-line pt-4 text-secondary">{signup ? "Already have an account? " : "New to the studio? "}
        <Link href={withWorkbenchReturn(signup ? "/login" : "/signup", workbench)} className="font-medium text-accent-ink hover:underline">{signup ? "Sign in" : "Create an account"}</Link>
      </p>
  </AccountFrame>;
}
