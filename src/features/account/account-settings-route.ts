/** Purpose: Protects profile, password changes and all-session logout with platform authentication. */

import { clearSessionCookie, currentUser } from "@/lib/auth";
import { matchesAccount } from "@/lib/security/studioRequest";
import { jsonResponse } from "@/lib/http";
import { changeAccountPassword, getAccountSettings, revokeAllAccountSessions, updateAccountName } from "@/services/accountSettings.service";
import { validateCurrentPassword, validateName, validateNewPassword } from "./account-input";
import { accountInput, accountRequest, limitAccountAction, signInRequired } from "./account-requests";

export function viewAccount(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    if (!user || !matchesAccount(request, user.id)) return signInRequired();
    const account = await getAccountSettings(user.id);
    return account ? jsonResponse({ account }) : signInRequired();
  });
}

export function updateAccount(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    if (!user || !matchesAccount(request, user.id)) return signInRequired();
    const fields = await accountInput(request);
    const name = validateName(fields.name);
    if (!name.ok) return jsonResponse({ message: name.message }, 400);
    const updated = await updateAccountName(user.id, name.value);
    return jsonResponse({ user: updated });
  });
}

export function changePassword(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    if (!user || !matchesAccount(request, user.id)) return signInRequired();
    const { currentPassword, password, confirmPassword } = await accountInput(request);
    if (!validateCurrentPassword(currentPassword)) return jsonResponse({ message: "Enter your current password." }, 400);
    const valid = validateNewPassword(password, confirmPassword);
    if (!valid.ok) return jsonResponse({ message: valid.message }, 400);
    return limitAccountAction("change", user.id, async () => {
      const result = await changeAccountPassword(user.id, currentPassword, valid.value);
      if (result === "unsupported") return jsonResponse({ message: "This account uses Google to sign in." }, 409);
      if (result === "incorrect") return jsonResponse({ message: "The current password is incorrect or recently changed." }, 401);
      await clearSessionCookie();
      return jsonResponse({ message: "Password changed. Sign in again to continue." });
    });
  });
}

export function logoutAll(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    if (!user || !matchesAccount(request, user.id)) return signInRequired();
    await revokeAllAccountSessions(user.id);
    await clearSessionCookie();
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  });
}
