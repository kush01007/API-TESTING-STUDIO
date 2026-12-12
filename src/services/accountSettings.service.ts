/** Purpose: Reads and updates the signed-in account's profile and password settings. */

import "server-only";
import { accountIdentity } from "@/lib/auth";
import { workspaceDb } from "@/lib/db";
import { lockAccount } from "@/lib/security/accountLock";
import { hashPassword, verifyPassword } from "@/lib/security/password";

export async function getAccountSettings(userId: string) {
  const user = await workspaceDb().user.findUnique({
    where: { id: userId },
    select: { ...accountIdentity, createdAt: true, emailVerifiedAt: true, passwordHash: true, googleSubject: true },
  });
  if (!user) return null;
  const { passwordHash, googleSubject, emailVerifiedAt, createdAt, ...identity } = user;
  return { ...identity, createdAt: createdAt.toISOString(), emailVerified: Boolean(emailVerifiedAt),
    methods: { password: Boolean(passwordHash), google: Boolean(googleSubject) } };
}

export function updateAccountName(userId: string, name: string) {
  return workspaceDb().user.update({ where: { id: userId }, data: { name }, select: accountIdentity });
}

export async function correctUnverifiedEmail(userId: string, email: string, password: string) {
  const db = workspaceDb();
  const account = await db.user.findUnique({
    where: { id: userId }, select: { email: true, emailVerifiedAt: true, passwordHash: true, googleSubject: true },
  });
  if (!account?.passwordHash || account.emailVerifiedAt || account.googleSubject) return "unsupported";
  if (account.email === email) return "same-email";
  if (!(await verifyPassword(password, account.passwordHash))) return "incorrect-password";

  try {
    return await db.$transaction(async (tx) => {
      if (!(await lockAccount(tx, userId))) return "unsupported";
      const updated = await tx.user.updateMany({
        where: { id: userId, email: account.email, emailVerifiedAt: null, googleSubject: null, passwordHash: account.passwordHash },
        data: { email },
      });
      if (!updated.count) return "unsupported";
      // An old inbox must be unable to verify the new address or reset this account's password.
      await tx.accountToken.deleteMany({ where: { userId } });
      return "changed";
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return "email-in-use";
    throw error;
  }
}

export async function changeAccountPassword(userId: string, currentPassword: string, password: string) {
  const db = workspaceDb();
  const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!user?.passwordHash) return "unsupported";
  if (!(await verifyPassword(currentPassword, user.passwordHash))) return "incorrect";
  const passwordHash = await hashPassword(password);
  return db.$transaction(async (tx) => {
    if (!(await lockAccount(tx, userId))) return "incorrect";
    const updated = await tx.user.updateMany({ where: { id: userId, passwordHash: user.passwordHash }, data: { passwordHash } });
    if (!updated.count) return "incorrect";
    await tx.accountToken.deleteMany({ where: { userId, purpose: "PASSWORD_RESET" } });
    await tx.session.deleteMany({ where: { userId } });
    return "changed";
  });
}

export async function revokeAllAccountSessions(userId: string) {
  await workspaceDb().$transaction(async (tx) => {
    if (await lockAccount(tx, userId)) await tx.session.deleteMany({ where: { userId } });
  });
}
