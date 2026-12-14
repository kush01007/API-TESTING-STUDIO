/** Purpose: Resolves provider subjects to accounts and allows password-confirmed Google linking. */

import "server-only";
import { accountIdentity, newSession } from "@/lib/auth";
import type { GoogleIdentity } from "@/lib/auth/google";
import { workspaceDb } from "@/lib/db";
import { lockAccount } from "@/lib/security/accountLock";
import { verifyPassword } from "@/lib/security/password";
import { provisionPersonalWorkspace } from "./workspace-access";

export async function loginWithGoogle(identity: GoogleIdentity, previousToken?: string, userAgent?: string | null) {
  const db = workspaceDb();
  try {
    return await db.$transaction(async (tx) => {
      let user = await tx.user.findUnique({
        where: { googleSubject: identity.subject }, select: { ...accountIdentity, emailVerifiedAt: true },
      });
      if (!user) {
        // A password account always requires explicit linking, even when both emails are verified.
        if (await tx.user.findUnique({ where: { email: identity.email }, select: { id: true } })) return null;
        user = await tx.user.create({
          data: { email: identity.email, name: identity.name, googleSubject: identity.subject,
            emailVerifiedAt: identity.verified ? new Date() : null },
          select: { ...accountIdentity, emailVerifiedAt: true },
        });
        await provisionPersonalWorkspace(tx, user.id);
      } else {
        if (!(await lockAccount(tx, user.id))) return null;
        if (!user.emailVerifiedAt && user.email === identity.email && identity.verified) {
          user = await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() },
            select: { ...accountIdentity, emailVerifiedAt: true } });
        }
      }
      return newSession(tx, user.id, previousToken, userAgent);
    });
  } catch (error) {
    // A concurrent registration or link may win the database's unique email/subject constraints.
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return null;
    throw error;
  }
}

export async function canLinkGoogle(userId: string, password: string) {
  const user = await workspaceDb().user.findUnique({
    where: { id: userId }, select: { passwordHash: true, googleSubject: true, emailVerifiedAt: true },
  });
  return Boolean(user?.emailVerifiedAt && !user.googleSubject && user.passwordHash && await verifyPassword(password, user.passwordHash));
}

export async function linkGoogleAccount(userId: string, sessionHash: string, identity: GoogleIdentity) {
  if (!identity.verified) return false;
  try {
    return await workspaceDb().$transaction(async (tx) => {
      if (!(await lockAccount(tx, userId))) return false;
      const session = await tx.session.findUnique({
        where: { tokenHash: sessionHash, userId, expiresAt: { gt: new Date() } }, select: { id: true },
      });
      if (!session) return false;
      const linked = await tx.user.updateMany({
        where: { id: userId, email: identity.email, emailVerifiedAt: { not: null }, passwordHash: { not: null }, googleSubject: null },
        data: { googleSubject: identity.subject },
      });
      return linked.count === 1;
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return false;
    throw error;
  }
}
