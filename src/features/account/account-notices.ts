/** Purpose: Maps account redirect outcomes to safe and actionable UI messages. */

export function googleNotice(status: unknown, linking = false) {
  if (status === "cancelled") return "Google sign-in was cancelled.";
  if (status === "existing") return "This email is already registered. Sign in with your original method, then connect Google in Account settings.";
  if (status === "unavailable") return "Google sign-in is unavailable.";
  if (status === "linked" && linking) return "Google is connected. You can use it the next time you sign in.";
  if (status === "failed") return linking
    ? "Google could not be connected. Choose the Google account with the same verified email."
    : "Google could not sign you in. Start again and check that your Google email is verified.";
  return "";
}
