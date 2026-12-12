/** Purpose: Edits the user's display name, sign-in methods, password and sessions. */

"use client";

import Link from "next/link";
import { ArrowLeft, Braces, KeyRound, Laptop, ShieldCheck, UserRound } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button, ConfirmButton, Notice } from "@/features/playground/workspace-controls";
import type { getAccountSettings } from "@/services/accountSettings.service";
import { withWorkbenchReturn } from "./workbench-return";
import { AccountFrame } from "./account-frame";
import { AccountFeedback, AccountPasswordInput, accountInputStyle, PasswordFields, performAccountAction, useAccountAction } from "./account-actions";
import { AccountAvatar } from "./account-avatar";
import { GoogleMark } from "./google-mark";
import { beginGoogle } from "./account-client";
import { validateName, validateNewPassword } from "./account-input";

const sections = [
  { id: "profile", name: "Profile", icon: UserRound },
  { id: "authentication", name: "Authentication", icon: KeyRound },
  { id: "security", name: "Security", icon: ShieldCheck },
  { id: "sessions", name: "Sessions", icon: Laptop },
  { id: "editor", name: "Editor", icon: Braces },
] as const;
const sectionStyle = "min-w-0 space-y-4";
const headingStyle = "studio-section-title border-b border-line pb-2";
const accountLink = "font-medium text-accent-ink hover:underline";

export function AccountSettings({ account, googleEnabled, notice, embedded = false, beforeLeave, onNameChange, editorSettings }: {
  account: NonNullable<Awaited<ReturnType<typeof getAccountSettings>>>; googleEnabled: boolean; notice: string;
  embedded?: boolean; beforeLeave?: () => boolean; onNameChange?: (name: string) => void; editorSettings?: ReactNode;
}) {
  const profile = useAccountAction();
  const password = useAccountAction();
  const google = useAccountAction();
  const sessions = useAccountAction();
  const [connecting, setConnecting] = useState(false);
  const [displayName, setDisplayName] = useState(account.name);
  const [section, setSection] = useState<(typeof sections)[number]["id"]>(notice ? "authentication" : "profile");

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = validateName(new FormData(event.currentTarget).get("name"));
    if (!name.ok) { profile.setError(name.message); return; }
    void profile.run(async () => {
      await performAccountAction("profile", { name: name.value }, "PATCH");
      setDisplayName(name.value);
      onNameChange?.(name.value);
      return "Display name saved.";
    });
  }

  function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const checked = validateNewPassword(data.password, data.confirmPassword);
    if (!checked.ok) { password.setError(checked.message); return; }
    if (beforeLeave?.() === false) return;
    void password.run(async () => {
      await performAccountAction("change-password", data);
      window.location.replace(withWorkbenchReturn("/login?password=changed", embedded));
    });
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const secret = new FormData(event.currentTarget).get("password");
    if (typeof secret !== "string" || beforeLeave?.() === false) return;
    void google.run(async () => {
      setConnecting(true);
      try { await beginGoogle("link", secret, embedded); }
      catch (error) { setConnecting(false); throw error; }
    });
  }

  function signOut(all: boolean) {
    if (beforeLeave?.() === false) return;
    void sessions.run(async () => {
      await performAccountAction(all ? "logout-all" : "logout");
      window.location.replace(withWorkbenchReturn("/login", embedded));
    });
  }

  const content = <>
    {!embedded && <Link className={`mt-3 inline-flex items-center gap-1.5 ${accountLink}`} href={account.emailVerified ? "/" : "/verify-email"}>
      <ArrowLeft size={14} aria-hidden="true" />
      {account.emailVerified ? "Back to workspace" : "Verify your email"}
    </Link>}
    {notice && <div className="mt-4"><Notice>{notice}</Notice></div>}
    <div className={embedded ? "dp-workgrid mt-3" : "mt-5 grid min-w-0 gap-5 md:grid-cols-[10rem_minmax(0,1fr)] md:gap-7"}>
      <nav aria-label="Account settings sections" className={embedded ? "dp-worknav dp-settings-nav" : "flex flex-wrap gap-1 border-b border-line pb-2 md:block md:space-y-1 md:self-start md:border-r md:border-b-0 md:pr-3 md:pb-0"}>
        {sections.filter(({ id }) => id !== "editor" || editorSettings).map(({ id, name, icon: Icon }) => <button key={id} type="button" aria-current={section === id ? "page" : undefined}
          aria-controls={`settings-${id}`} onClick={() => setSection(id)}
          className="studio-nav-item text-sm md:w-full">
          <Icon size={15} aria-hidden="true" className="shrink-0" />{name}
        </button>)}
      </nav>
      <div className={embedded ? "dp-workpane dp-settings-body" : "w-full min-w-0 max-w-2xl"}>
      {editorSettings && <section id="settings-editor" hidden={section !== "editor"} aria-labelledby="editor-settings-heading">{editorSettings}</section>}
      <section id="settings-profile" hidden={section !== "profile"} className={sectionStyle} aria-labelledby="profile-heading">
        <h2 id="profile-heading" className={headingStyle}>Profile</h2>
        <div className="min-w-0">
          <div className="flex min-w-0 items-start gap-3">
            <AccountAvatar name={displayName} className="size-9" />
            <div className="min-w-0">
              <p className="wrap-anywhere font-semibold">{displayName}</p>
              <p className="wrap-anywhere text-secondary">{account.email}</p>
              <p className={`mt-1 flex items-center gap-1.5 text-xs ${account.emailVerified ? "text-positive" : "text-warning"}`}>
                <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                {account.emailVerified ? "Verified" : "Unverified"}
              </p>
            </div>
          </div>
          <form className="mt-4 max-w-md" onSubmit={save}>
            <fieldset disabled={profile.pending} className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 basis-44 font-medium">Display name
                <input name="name" defaultValue={account.name} autoComplete="name" required maxLength={100} className={`${accountInputStyle} mt-1 block w-full`} />
              </label>
              <Button variant="primary" className="min-h-10" type="submit">{profile.pending ? "Saving…" : "Save changes"}</Button>
            </fieldset>
          </form>
          <AccountFeedback {...profile} />
        </div>
      </section>

      <section id="settings-authentication" hidden={section !== "authentication"} className={sectionStyle} aria-labelledby="methods-heading">
        <h2 id="methods-heading" className={headingStyle}>Authentication</h2>
        <div className="min-w-0">
          <p className="mb-3 text-secondary">Manage how you sign in to the studio.</p>
          <ul className="max-w-md divide-y divide-line">
            <li className="flex items-center justify-between gap-3 pb-2.5">
              <span className="flex items-center gap-2 font-medium"><KeyRound size={16} aria-hidden="true" className="text-secondary" /> Password</span>
              <span className="text-secondary">{account.methods.password ? "Enabled" : "Unavailable"}</span>
            </li>
            <li className="flex items-center justify-between gap-3 py-2.5">
              <span className="flex items-center gap-2 font-medium"><GoogleMark /> Google</span>
              <span className="text-secondary">{account.methods.google ? "Connected" : "Not connected"}</span>
            </li>
          </ul>
          {!account.methods.google && account.methods.password && (account.emailVerified && googleEnabled
            ? <form className="mt-2 max-w-md" onSubmit={connect}>
              <p className="mb-3 text-secondary">Use the Google account with the same verified email.</p>
              <fieldset disabled={google.pending || connecting} className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 basis-48"><AccountPasswordInput name="password" label="Password to connect Google" /></div>
                <Button className="min-h-10" type="submit">{google.pending || connecting ? "Opening Google…" : "Connect Google"}</Button>
              </fieldset>
            </form>
            : <p className="mt-2 text-secondary">{googleEnabled ? "Verify your email to connect Google." : "Google sign-in is unavailable."}</p>)}
          <AccountFeedback {...google} />
        </div>
      </section>

      <section id="settings-security" hidden={section !== "security"} className={sectionStyle} aria-labelledby="password-heading">
        <h2 id="password-heading" className={headingStyle}>Security</h2>
        {account.methods.password ? <div className="min-w-0">
          <h3 className="font-semibold">Change password</h3>
          <p className="mt-1 text-secondary">Changing your password signs out all sessions.</p>
          <form className="mt-3" onSubmit={change}>
            <fieldset disabled={password.pending} className="max-w-sm space-y-4">
              <PasswordFields current />
              <Button variant="primary" type="submit">{password.pending ? "Changing password…" : "Change password"}</Button>
            </fieldset>
          </form>
          <AccountFeedback {...password} />
        </div> : <p className="text-secondary">Your account uses Google sign-in. Manage your password in your Google account.</p>}
      </section>

      <section id="settings-sessions" hidden={section !== "sessions"} className={sectionStyle} aria-labelledby="sessions-heading">
        <h2 id="sessions-heading" className={headingStyle}>Sessions</h2>
        <div className="min-w-0">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div><h3 className="font-semibold">This session</h3><p className="text-secondary">Sign out of this browser.</p></div>
              <Button disabled={sessions.pending} onClick={() => signOut(false)}>Sign out</Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="font-semibold text-negative">All sessions</h3><p className="text-secondary">Revoke sign-in across all browsers and devices.</p></div>
              <ConfirmButton disabled={sessions.pending} title="Sign out all sessions?"
                description="You’ll need to sign in again on every browser and device, including this one."
                onConfirm={() => signOut(true)}>Sign out all sessions</ConfirmButton>
            </div>
          </div>
          <AccountFeedback {...sessions} />
        </div>
      </section>
      </div>
    </div>
  </>;
  const title = "Account settings";
  const description = "Manage your profile, sign-in methods and active sessions.";
  return embedded ? <section className="dp-workpage">
    <header className="dp-page-heading"><div><h1 className="studio-page-title">{title}</h1><p className="text-secondary">{description}</p></div></header>
    {content}
  </section> : <AccountFrame title={title} description={description} wide>{content}</AccountFrame>;
}
