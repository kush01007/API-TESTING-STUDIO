/** Purpose: Binds a short-lived Google challenge and optional link intent to the initiating browser. */

import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { newGoogleChallenge } from "./google";

type Challenge = ReturnType<typeof newGoogleChallenge> & { expires: number; workbench?: boolean; link?: { userId: string; sessionHash: string } };
const lifetime = 10 * 60;

function cookie() {
  const secure = process.env.NODE_ENV === "production";
  return { name: secure ? "__Host-studio-google" : "studio-google", options: { httpOnly: true, secure, sameSite: "lax" as const, path: "/" } };
}

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update("studio-google-challenge.v1.").update(payload).digest();
}

export async function rememberGoogleChallenge(
  challenge: ReturnType<typeof newGoogleChallenge>, secret: string, link?: Challenge["link"], workbench = false,
) {
  const { name, options } = cookie();
  const payload = Buffer.from(JSON.stringify({ ...challenge, link, ...(workbench && { workbench: true }), expires: Date.now() + lifetime * 1000 })).toString("base64url");
  (await cookies()).set(name, `${payload}.${signature(payload, secret).toString("base64url")}`, { ...options, maxAge: lifetime });
}

export async function consumeGoogleChallenge(state: string | null, secret: string): Promise<Challenge | null> {
  const { name, options } = cookie();
  const jar = await cookies();
  const value = jar.get(name)?.value;
  if (!value || !state || value.length > 1800 || !/^[\w-]+\.[\w-]{43}$/.test(value)) return null;
  const [payload, mac] = value.split(".");
  if (!timingSafeEqual(signature(payload, secret), Buffer.from(mac, "base64url"))) return null;
  // A correctly signed payload can only originate from rememberGoogleChallenge.
  const challenge = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Challenge;
  if (challenge.expires <= Date.now() || challenge.state !== state) return null;
  jar.set(name, "", { ...options, maxAge: 0, expires: new Date(0) });
  return challenge;
}
