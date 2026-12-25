/** Purpose: Issues, resolves, and revokes database-backed platform sessions. */

import "server-only";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import type { Prisma } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { workspaceEnabled } from "@/lib/env";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/security/opaqueToken";

export type AccountIdentity = { id: string; name: string; email: string };
export type AccountSession = AccountIdentity & { emailVerified: boolean; executionSessionId?: string };
export const accountIdentity = { id: true, name: true, email: true } as const;
export const SESSION_SECONDS = 7 * 24 * 60 * 60;

function cookieName() {
  return process.env.NODE_ENV === "production" ? "__Host-studio-session" : "studio-session";
}

function cookieOptions() {
  return { path: "/", httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const };
}

export async function currentUser(includeExecutionSession = false): Promise<AccountSession | null> {
  if (!workspaceEnabled()) return null;
  const hash = hashOpaqueToken(await currentSessionToken());
  if (!hash) return null;
  const session = await workspaceDb().session.findUnique({
    where: { tokenHash: hash, expiresAt: { gt: new Date() },
      user: { OR: [{ passwordHash: { not: null } }, { googleSubject: { not: null } }] } },
    select: { ...(includeExecutionSession && { id: true }), user: { select: { ...accountIdentity, emailVerifiedAt: true } } },
  });
  if (!session) return null;
  const { emailVerifiedAt, ...identity } = session.user;
  return { ...identity, emailVerified: Boolean(emailVerifiedAt), ...(includeExecutionSession && { executionSessionId: session.id }) };
}

export async function newSession(tx: Prisma.TransactionClient, userId: string, previousToken?: string, userAgent?: string | null) {
  const token = newOpaqueToken();
  const oldHash = hashOpaqueToken(previousToken);
  if (oldHash) await tx.session.deleteMany({ where: { tokenHash: oldHash } });
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000);
  // Store recognized labels rather than arbitrary user-agent text.
  const browser = userAgent && [/\bEdg(?:A|iOS)?\//, /\b(?:Firefox|FxiOS)\//, /\b(?:Chrome|CriOS)\//, /\bSafari\//]
    .find((pattern) => pattern.test(userAgent))?.exec(userAgent)?.[0].slice(0, -1);
  const platform = userAgent?.match(/Windows NT|Android|iPhone|iPad|Macintosh|Linux/)?.[0];
  const signInClient = [browser?.replace(/^Edg(?:A|iOS)?$/, "Edge").replace(/^FxiOS$/, "Firefox").replace(/^CriOS$/, "Chrome"), platform].filter(Boolean).join(" · ");
  await tx.session.create({
    data: { userId, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt,
      ...(signInClient && { userAgent: signInClient }) }, select: { id: true },
  });
  return { token, expiresAt };
}

export async function currentSessionToken() {
  return (await cookies()).get(cookieName())?.value;
}

export async function setSessionCookie(session: { token: string; expiresAt: Date }) {
  (await cookies()).set(cookieName(), session.token, { ...cookieOptions(), expires: session.expiresAt });
}

export async function revokeSession() {
  const hash = hashOpaqueToken(await currentSessionToken());
  if (hash) await workspaceDb().session.deleteMany({ where: { tokenHash: hash } });
  await clearSessionCookie();
}

export async function clearSessionCookie() {
  (await cookies()).set(cookieName(), "", { ...cookieOptions(), maxAge: 0, expires: new Date(0) });
}
