/** Purpose: Starts and completes Google sign-in or password-confirmed account linking. */

import { currentSessionToken, currentUser, setSessionCookie } from "@/lib/auth";
import { googleAuthorization, googleSettings, newGoogleChallenge, redeemGoogleCode } from "@/lib/auth/google";
import { consumeGoogleChallenge, rememberGoogleChallenge } from "@/lib/auth/google-cookie";
import { appOrigin, studioOrigin, workspaceEnabled } from "@/lib/env";
import { jsonResponse } from "@/lib/http";
import { hashOpaqueToken } from "@/lib/security/opaqueToken";
import { canLinkGoogle, linkGoogleAccount, loginWithGoogle } from "@/services/googleAccount.service";
import { accountInput, accountRequest, limitAccountAction, signInRequired } from "./account-requests";
import { withWorkbenchReturn } from "./workbench-return";
import { validateCurrentPassword } from "./account-input";

export function startGoogle(request: Request) {
  return accountRequest(request, async () => {
    const settings = googleSettings();
    if (!settings) return jsonResponse({ message: "Google sign-in is not configured." }, 503);
    if (studioOrigin(request) !== settings.origin) return jsonResponse({ message: "Open the studio at its configured APP_URL to use Google." }, 403);
    const input = await accountInput(request);
    if (input.intent !== "login" && input.intent !== "link") return jsonResponse({ message: "Select a Google sign-in action." }, 400);

    const workbench = process.env.NODE_ENV === "development" && input.workbench === true;
    const start = async (link?: { userId: string; sessionHash: string }) => {
      const challenge = newGoogleChallenge();
      const url = await googleAuthorization(settings, challenge);
      await rememberGoogleChallenge(challenge, settings.clientSecret, link, workbench);
      return jsonResponse({ url: url.href });
    };

    if (input.intent === "login") return limitAccountAction("google", "browser", () => start());

    const user = await currentUser();
    const sessionHash = hashOpaqueToken(await currentSessionToken());
    if (!user || !sessionHash) return signInRequired();
    if (!user.emailVerified) return jsonResponse({ message: "Verify your email before connecting Google." }, 403);
    const password = input.password;
    if (!validateCurrentPassword(password)) return jsonResponse({ message: "Enter your current password to connect Google." }, 400);
    return limitAccountAction("link", user.id, async () => {
      if (!(await canLinkGoogle(user.id, password))) return jsonResponse({ message: "Google could not be linked with those credentials." }, 401);
      return start({ userId: user.id, sessionHash });
    });
  });
}

export async function finishGoogle(request: Request) {
  const origin = appOrigin();
  if (!origin || origin !== studioOrigin(request)) return jsonResponse({ message: "Use the configured studio origin." }, 403);
  const settings = googleSettings();
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  const go = (path: string) => new Response(null, { status: 303, headers: { ...headers, Location: new URL(path, origin).href } });
  if (!workspaceEnabled() || !settings) return go("/login?google=unavailable");

  const url = new URL(request.url);
  let failure = "/login?google=failed";
  try {
    if (url.searchParams.getAll("state").length !== 1) return go(failure);
    const challenge = await consumeGoogleChallenge(url.searchParams.get("state"), settings.clientSecret);
    if (!challenge) return go(failure);
    const workbench = process.env.NODE_ENV === "development" && challenge.workbench === true;
    const account = workbench
      ? "/workbench?view=account&google=" : "/account?google=";
    failure = challenge.link ? account + "failed" : withWorkbenchReturn(failure, workbench);
    if (url.searchParams.get("error") === "access_denied") {
      return go(challenge.link ? account + "cancelled" : withWorkbenchReturn("/login?google=cancelled", workbench));
    }
    if (url.searchParams.has("error") || url.searchParams.getAll("code").length !== 1) return go(failure);
    const identity = await redeemGoogleCode(settings, url.search, challenge);
    if (!identity) return go(failure);
    const sessionToken = await currentSessionToken();
    if (challenge.link) {
      if (hashOpaqueToken(sessionToken) !== challenge.link.sessionHash) return go(failure);
      return go(await linkGoogleAccount(challenge.link.userId, challenge.link.sessionHash, identity) ? account + "linked" : failure);
    }
    const session = await loginWithGoogle(identity, sessionToken);
    if (!session) return go(withWorkbenchReturn("/login?google=existing", workbench));
    await setSessionCookie(session);
    return go(workbench ? "/workbench" : "/");
  } catch {
    return go(failure);
  }
}
