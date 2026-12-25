/** Purpose: Shares pending feedback and accessible password inputs across account forms. */

"use client";

import { Eye, EyeOff } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/features/playground/workspace-controls";
import { accountError, sendAccountRequest } from "./account-client";
import type { Validation } from "./account-input";

export const accountInputStyle = "studio-control min-h-10";
export const accountPrimaryStyle = "min-h-10 bg-(--account-action) enabled:hover:bg-action";

export function useFieldError() {
  const [error, setError] = useState<{ field: string; message: string }>();
  function show(form: HTMLFormElement, problem: Extract<Validation<unknown>, { ok: false }>) {
    const field = problem.field ?? "email";
    setError({ field, message: problem.message });
    form.querySelector<HTMLInputElement>(`input[name="${field}"]`)?.focus();
  }
  function input(name: string, hint?: string) {
    const invalid = error?.field === name;
    return { "aria-invalid": invalid || undefined, "aria-describedby": invalid ? "account-field-error" : hint,
      onChange: () => { if (invalid) setError(undefined); } };
  }
  function message(name: string) {
    return error?.field === name && <span id="account-field-error" role="alert" className="mt-1 block text-xs text-negative">{error.message}</span>;
  }
  return { show, input, message, clear: () => setError(undefined) };
}

export function useAccountAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function run(action: () => Promise<string | void>) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      const message = await action();
      if (message) setNotice(message);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The studio could not complete your request.");
    } finally {
      setPending(false);
    }
  }

  return { pending, error, notice, run, setError };
}

export function AccountFeedback({ error, notice }: { error: string; notice: string }) {
  return <>
    {error && <p role="alert" className="mt-3 wrap-anywhere border-l-2 border-negative bg-negative-bg px-3 py-2 text-negative">{error}</p>}
    {notice && <p role="status" className="mt-3 wrap-anywhere border-l-2 border-positive bg-positive-bg px-3 py-2 text-positive">{notice}</p>}
  </>;
}

export function AccountPasswordInput({ name, label, autoComplete = "current-password", required = true, hint, fields }: {
  name: string; label: string; autoComplete?: string; required?: boolean; hint?: string; fields?: ReturnType<typeof useFieldError>;
}) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return <div>
      <label htmlFor={id} className="font-medium">{label}</label>
      <div className="relative mt-1">
        <input id={id} name={name} type={visible ? "text" : "password"} autoComplete={autoComplete}
          aria-describedby={hint ? `${id}-hint` : undefined} {...fields?.input(name, hint ? `${id}-hint` : undefined)} required={required} maxLength={256}
          className={`${accountInputStyle} block w-full pr-10`} />
        <Button variant="quiet" className="absolute inset-y-0 right-0 px-3" onClick={() => setVisible(!visible)}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}>
          {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
        </Button>
      </div>
      {fields?.message(name) || (hint && <p id={`${id}-hint`} className="mt-1 text-xs text-secondary">{hint}</p>)}
  </div>;
}

export function PasswordFields({ current = false, fields }: { current?: boolean; fields?: ReturnType<typeof useFieldError> }) {
  return <div className="space-y-3">
    {current && <AccountPasswordInput name="currentPassword" label="Current password" />}
    <AccountPasswordInput name="password" label="New password" autoComplete="new-password" hint="Use at least 15 characters." fields={fields} />
    <AccountPasswordInput name="confirmPassword" label="Confirm new password" autoComplete="new-password" fields={fields} />
  </div>;
}

export async function performAccountAction(path: string, input: object = {}, method = "POST") {
  const response = await sendAccountRequest(path, input, method);
  if (!response.ok) throw new Error(await accountError(response));
  return response;
}
