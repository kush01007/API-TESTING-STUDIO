/** Purpose: Handles account verification, resend and password recovery requests. */

import { after } from "next/server";
import { clearSessionCookie, currentUser, currentSessionToken } from "@/lib/auth";
import { hashOpaqueToken } from "@/lib/security/opaqueToken";
import { jsonResponse } from "@/lib/http";
import { accountEmailConfigured, confirmEmail, replaceForgottenPassword, requestPasswordReset, sendAccountLink } from "@/services/accountToken.service";
import { reserveAuthAttempt } from "@/lib/security/rateLimiter";
import { correctUnverifiedEmail } from "@/services/accountSettings.service";
import { accountInput, accountRequest, limitAccountAction, signInRequired } from "./account-requests";
import { validateCurrentPassword, validateEmail, validateNewPassword } from "./account-input";

const unavailable = () => jsonResponse({ message: "Account email delivery is currently unavailable." }, 503);
const invalidLink = () => jsonResponse({ message: "This link is invalid, expired, or has already been used." }, 400);

export function forgotPassword(request: Request) {
  return accountRequest(request, async () => {
    if (!accountEmailConfigured()) return unavailable();
    const { email } = await accountInput(request);
    const valid = validateEmail(email);
    if (valid.ok) {
      const attempt = reserveAuthAttempt("forgot", valid.value);
      if (attempt.allowed) {
        after(async () => {
          try { await requestPasswordReset(valid.value); }
          catch { /* Recovery responses are deliberately independent of account existence and delivery. */ }
          finally { attempt.release(); }
        });
      }
    }
    return jsonResponse({ message: "If that address can use password recovery, you’ll receive a reset link." }, 202);
  });
}

export function resendVerification(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    if (!user) return signInRequired();
    if (!accountEmailConfigured()) return unavailable();
    return limitAccountAction("resend", user.id, async () => {
      const result = await sendAccountLink(user.id, "EMAIL_VERIFICATION");
      if (result.status === "cooldown") return jsonResponse({ message: "Wait for the resend timer before requesting another email." }, 429,
        { "Retry-After": String(result.retryAfter) });
      if (result.status === "unavailable") {
        return jsonResponse({ message: "Email delivery is currently unavailable. Try again after the resend timer." }, 503,
          { "Retry-After": String(result.retryAfter) });
      }
      const message = result.status === "sent" ? "Verification email accepted for sending. Check your inbox." : "This address is already verified.";
      return jsonResponse({ message, cooldownSeconds: result.status === "sent" ? result.retryAfter : 0 });
    });
  });
}

export function verifyEmail(request: Request) {
  return accountRequest(request, async () => {
    const { token, password } = await accountInput(request);
    const key = hashOpaqueToken(token);
    if (!key) return jsonResponse({ message: "This verification link is invalid or has already been used." }, 422);
    return limitAccountAction("verify", key, async () => {
      const user = await currentUser();
      const result = await confirmEmail(key, user?.id, validateCurrentPassword(password) ? password : undefined);
      switch (result) {
        case "verified": return jsonResponse({ message: "Your email is verified." });
        case "expired": return jsonResponse({ message: "This verification link has expired. Request a new one in the studio." }, 410);
        case "google-session-required": return jsonResponse({ message: "Sign in with Google for this account, then reopen the verification link." }, 403);
        case "password-required": return jsonResponse({ message: "Enter the password you chose when you registered." }, 400);
        case "incorrect-password": return jsonResponse({ message: "That password did not match this account." }, 401);
        default: return jsonResponse({ message: "This verification link is invalid or has already been used." }, 422);
      }
    });
  });
}

export function correctEmail(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    if (!user) return signInRequired();
    if (!accountEmailConfigured()) return unavailable();
    const { email, password } = await accountInput(request);
    const address = validateEmail(email);
    if (!address.ok) return jsonResponse({ message: address.message }, 400);
    if (!validateCurrentPassword(password)) return jsonResponse({ message: "Enter your current password." }, 400);

    return limitAccountAction("correction", user.id, async () => {
      const result = await correctUnverifiedEmail(user.id, address.value, password);
      if (result === "same-email") return jsonResponse({ message: "Enter a different email address." }, 400);
      if (result === "incorrect-password") return jsonResponse({ message: "The current password is incorrect." }, 401);
      if (result === "email-in-use") return jsonResponse({ message: "That email address cannot be used." }, 409);
      if (result !== "changed") return jsonResponse({ message: "Only unverified password accounts can correct their email." }, 403);
      const delivery = await sendAccountLink(user.id, "EMAIL_VERIFICATION", address.value).catch(() => null);
      return jsonResponse({
        email: address.value,
        cooldownSeconds: delivery?.retryAfter ?? 0,
        message: delivery?.status === "sent" ? "Email updated. Check your new inbox for a verification link."
          : "Email updated. If a verification email doesn’t arrive, request another one.",
      });
    });
  });
}

export function requestPasswordSetup(request: Request) {
  return accountRequest(request, async () => {
    const user = await currentUser();
    if (!user?.emailVerified) return signInRequired();
    return limitAccountAction("resend", user.id, async () => {
      const result = await sendAccountLink(user.id, "PASSWORD_SETUP", user.email);
      if (result.status === "cooldown") return jsonResponse({ message: "Wait a minute before requesting another link." }, 429);
      if (result.status !== "sent") return jsonResponse({ message: "Password setup is unavailable for this account." }, 409);
      return jsonResponse({ message: "Check your verified inbox for a password setup link." });
    });
  });
}

export function resetPassword(request: Request) {
  return accountRequest(request, async () => {
    const { token, password, confirmPassword, setup } = await accountInput(request);
    const key = hashOpaqueToken(token);
    if (!key) return invalidLink();
    const valid = validateNewPassword(password, confirmPassword);
    if (!valid.ok) return jsonResponse({ message: valid.message }, 400);
    return limitAccountAction("reset", key, async () => {
      const user = setup === true ? await currentUser() : null;
      if (setup === true && !user?.emailVerified) return signInRequired();
      if (!(await replaceForgottenPassword(token, valid.value, user?.id))) return invalidLink();
      if (await currentSessionToken()) await clearSessionCookie();
      return jsonResponse({ message: "Password reset. Sign in with your new password." });
    });
  });
}
