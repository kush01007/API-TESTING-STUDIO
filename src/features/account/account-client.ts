/** Purpose: Builds same-origin JSON headers and reads safe account error messages. */

import { invalidateAccountState } from "@/features/workbench/draft-storage";

export const studioJsonHeaders = { "Content-Type": "application/json", "X-Studio-Request": "1" };

export function studioClientHeaders() {
  const account = typeof document === "undefined" ? undefined : document.querySelector<HTMLElement>("[data-studio-account]")?.dataset.studioAccount;
  return { ...studioJsonHeaders, ...(account && { "X-Studio-Account": account }) };
}

export async function sendAccountRequest(path: string, input: object = {}, method = "POST") {
  const response = await fetch(`/api/auth/${path}`, { method, headers: studioClientHeaders(), body: JSON.stringify(input) });
  if (response.ok && ["logout", "logout-all", "login", "signup", "reset-password", "change-password"].includes(path)) {
    await invalidateAccountState();
  }
  return response;
}

export async function accountError(response: Response) {
  const body: unknown = await response.json().catch(() => null);
  if (body && typeof body === "object" && "message" in body && typeof body.message === "string") {
    return body.message;
  }
  return "The studio could not complete your request. Try again.";
}

export async function beginGoogle(intent: "login" | "link", password?: string, workbench = false) {
  const response = await sendAccountRequest("google/start", { intent, password, ...(workbench && { workbench: true }) });
  if (!response.ok) throw new Error(await accountError(response));
  const { url } = await response.json() as { url: string };
  const target = new URL(url);
  if (target.origin !== "https://accounts.google.com") throw new Error("Google sign-in is unavailable.");
  window.location.assign(target.href);
}
