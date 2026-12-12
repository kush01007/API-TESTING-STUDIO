/** Purpose: Exchanges Google authorization codes and validates signed OpenID Connect identity claims. */

import "server-only";
import * as oidc from "openid-client";
import { validateEmail, validateName } from "@/features/account/account-input";
import { appOrigin } from "@/lib/env";

export const googleCallbackPath = "/api/auth/google/callback";
export const googleIssuer = "https://accounts.google.com";

export function googleSettings() {
  const origin = appOrigin();
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return origin && clientId && clientSecret ? { origin, clientId, clientSecret } : null;
}

type Settings = NonNullable<ReturnType<typeof googleSettings>>;
type GoogleConfig = { clientId: string; clientSecret: string; config: Promise<oidc.Configuration> };
let cached: GoogleConfig | undefined;

async function discovery(settings: Settings) {
  if (cached?.clientId === settings.clientId && cached.clientSecret === settings.clientSecret) return cached.config;
  const config = oidc.discovery(new URL(googleIssuer), settings.clientId, { id_token_signed_response_alg: "RS256" },
    oidc.ClientSecretPost(settings.clientSecret), { timeout: 8, execute: [oidc.enableNonRepudiationChecks] });
  cached = { clientId: settings.clientId, clientSecret: settings.clientSecret, config };
  try { return await config; }
  catch (error) {
    if (cached.config === config) cached = undefined;
    throw error;
  }
}

export function newGoogleChallenge() {
  return { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier() };
}

type Challenge = ReturnType<typeof newGoogleChallenge>;
export type GoogleIdentity = { subject: string; email: string; name: string; verified: boolean };

export async function googleAuthorization(settings: Settings, challenge: Challenge) {
  return oidc.buildAuthorizationUrl(await discovery(settings), {
    redirect_uri: new URL(googleCallbackPath, settings.origin).href,
    scope: "openid email profile",
    response_type: "code",
    code_challenge: await oidc.calculatePKCECodeChallenge(challenge.verifier),
    code_challenge_method: "S256",
    state: challenge.state,
    nonce: challenge.nonce,
  });
}

export function googleIdentity(claims: Record<string, unknown>, clientId: string, nonce: string, now = Date.now()): GoogleIdentity | null {
  // The library verifies the signature and OIDC claims. Apply the studio's additional identity rules here.
  const { iss, sub, aud, azp, exp } = claims;
  if (iss !== googleIssuer || typeof sub !== "string" || !/^[\x21-\x7e]{1,255}$/.test(sub) ||
      (aud !== clientId && !(Array.isArray(aud) && aud.includes(clientId) && azp === clientId)) ||
      (azp !== undefined && azp !== clientId) || typeof exp !== "number" || !Number.isFinite(exp) ||
      exp * 1000 <= now || claims.nonce !== nonce) return null;
  const email = validateEmail(claims.email);
  if (!email.ok || claims.email_verified !== true) return null;
  const domain = email.value.split("@")[1];
  const verified = domain === "gmail.com" || claims.hd === domain;
  const name = validateName(claims.name);
  return { subject: sub, email: email.value, name: name.ok ? name.value : email.value.split("@")[0], verified };
}

export async function redeemGoogleCode(settings: Settings, search: string, challenge: Challenge) {
  const url = new URL(googleCallbackPath, settings.origin);
  url.search = search;
  const tokens = await oidc.authorizationCodeGrant(await discovery(settings), url, {
    expectedState: challenge.state, expectedNonce: challenge.nonce, pkceCodeVerifier: challenge.verifier, idTokenExpected: true,
  });
  const claims = tokens.claims();
  return claims ? googleIdentity(claims, settings.clientId, challenge.nonce) : null;
}
