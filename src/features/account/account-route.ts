/** Purpose: Applies account API request guards and translates authentication outcomes into safe responses. */

import { currentSessionToken, currentUser, revokeSession, setSessionCookie } from "@/lib/auth";
import { after } from "next/server";
import { jsonResponse, readJson } from "@/lib/http";
import { reserveAuthAttempt } from "@/lib/security/rateLimiter";
import { accountEmailConfigured, sendAccountLink } from "@/services/accountToken.service";
import { loginAccount, registerAccount } from "@/services/user.service";
import { validateCredentials, validateSignup } from "./account-input";
import { accountGuard, unavailable } from "./account-requests";

const loginFailure = () => jsonResponse({ message: "Email or password is incorrect." }, 401);

export async function authenticate(request: Request, action: "signup" | "login") {
  const rejected = accountGuard(request);
  if (rejected) return rejected;

  const input = await readJson(request, 8 * 1024);
  if (!input.ok) return jsonResponse({ message: input.message }, input.status);
  const signup = action === "signup" ? validateSignup(input.value) : null;
  if (signup && !signup.ok) return jsonResponse({ message: signup.message }, 400);
  const credentials = signup ?? validateCredentials(input.value);
  if (!credentials.ok) return loginFailure();

  const attempt = reserveAuthAttempt(action, credentials.value.email);
  if (!attempt.allowed) {
    return jsonResponse({ message: "Too many attempts. Try again later." }, 429, { "Retry-After": String(attempt.retryAfter) });
  }
  try {
    const previousToken = await currentSessionToken();
    const agent = request.headers.get("user-agent");
    const result = signup?.ok ? await registerAccount(signup.value, previousToken, agent) : await loginAccount(credentials.value, previousToken, agent);
    if (!result) return loginFailure();
    await setSessionCookie(result.session);
    if (action === "signup" && accountEmailConfigured()) {
      after(async () => { await sendAccountLink(result.user.id, "EMAIL_VERIFICATION").catch(() => {}); });
    }
    return jsonResponse({ user: result.user }, action === "signup" ? 201 : 200);
  } catch (error) {
    if (action === "signup" && error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return jsonResponse({ message: "An account could not be created with this email. Try signing in." }, 409);
    }
    return unavailable();
  } finally {
    attempt.release();
  }
}

export async function logout(request: Request) {
  const rejected = accountGuard(request);
  if (rejected) return rejected;
  try {
    await revokeSession();
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch {
    return unavailable();
  }
}

export async function sessionStatus(request: Request) {
  const rejected = accountGuard(request);
  if (rejected) return rejected;
  try {
    const user = await currentUser();
    return user ? jsonResponse({ user }) : jsonResponse({ message: "Sign in to continue." }, 401);
  } catch {
    return unavailable();
  }
}
