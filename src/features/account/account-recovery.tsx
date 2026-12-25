/** Purpose: Presents verification, resend, forgot-password and password-reset screens. */

"use client";

import { ArrowLeft, Mail, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/features/playground/workspace-controls";
import { clearLink, subscribeToLink, tokenFromLink } from "./account-link";
import { AccountFrame } from "./account-frame";
import { validateEmail, validateNewPassword } from "./account-input";
import { AccountFeedback, accountInputStyle, accountPrimaryStyle, PasswordFields, performAccountAction, useAccountAction, useFieldError } from "./account-actions";

const accountLink = "font-medium text-accent-ink hover:underline";
const invalidLink = "This link is invalid, expired, or has already been used.";

export function ForgotPassword({ emailEnabled }: { emailEnabled: boolean }) {
  const action = useAccountAction();
  const fields = useFieldError();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = validateEmail(new FormData(event.currentTarget).get("email"));
    if (!email.ok) { action.setError(""); fields.show(event.currentTarget, email); return; }
    fields.clear();
    void action.run(async () => {
      await performAccountAction("forgot-password", { email: email.value });
      return "If that address can use password recovery, you’ll receive a reset link.";
    });
  }
  return <AccountFrame split title="Forgot your password?" icon={<Mail size={21} />} description="Enter the email associated with your studio account.">
    {!emailEnabled && <p role="status" className="mt-4 text-secondary">Email delivery is currently unavailable. Contact the studio administrator.</p>}
    <form onSubmit={submit} className="mt-5">
      <fieldset disabled={!emailEnabled || action.pending || Boolean(action.notice)} className="space-y-4">
        <label className="block font-medium">Email address
          <input name="email" type="email" autoComplete="username" required maxLength={320} {...fields.input("email")} className={`${accountInputStyle} mt-1 block w-full`} />
          {fields.message("email")}
        </label>
        <Button variant="primary" type="submit" className={`${accountPrimaryStyle} w-full`}>{action.pending ? "Sending request…" : "Send reset link"}</Button>
      </fieldset>
    </form>
    <AccountFeedback {...action} />
    <Link href="/login" className={`mt-5 inline-flex items-center gap-1.5 ${accountLink}`}>
      <ArrowLeft size={14} aria-hidden="true" />Back to sign in
    </Link>
  </AccountFrame>;
}

export function ResetPassword() {
  const action = useAccountAction();
  const fields = useFieldError();
  const setup = useSyncExternalStore(subscribeToLink, () => new URLSearchParams(window.location.search).has("setup"), () => false);
  const hasLink = useSyncExternalStore(subscribeToLink, () => Boolean(tokenFromLink()), () => false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = tokenFromLink();
    if (!token) { action.setError(invalidLink); return; }
    const data = new FormData(event.currentTarget);
    const password = validateNewPassword(data.get("password"), data.get("confirmPassword"));
    if (!password.ok) { action.setError(""); fields.show(event.currentTarget, password); return; }
    fields.clear();
    void action.run(async () => {
      await performAccountAction("reset-password", { token, setup, password: password.value, confirmPassword: data.get("confirmPassword") });
      clearLink();
      window.location.replace("/login?password=reset");
    });
  }
  return <AccountFrame split title={setup ? "Set a password" : "Reset password"} icon={<LockKeyhole size={21} />} description={hasLink ? "Choose a new password for your studio account." : "Open the link from your email to set a new password."}>
    <form onSubmit={submit} className="mt-5">
      <fieldset disabled={!hasLink || action.pending} className="space-y-4">
        <PasswordFields fields={fields} />
        <Button type="submit" variant="primary" className={`${accountPrimaryStyle} w-full`}>{action.pending ? "Saving…" : setup ? "Set password" : "Reset password"}</Button>
      </fieldset>
    </form>
    <AccountFeedback {...action} />
    <Link className={`mt-5 ${accountLink}`} href={setup ? "/?view=account" : "/forgot-password"}>{setup ? "Account settings" : "Request a new reset link"}</Link>
  </AccountFrame>;
}
