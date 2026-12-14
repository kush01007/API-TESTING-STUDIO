/**
 * Purpose: Creates platform accounts and verifies credentials before issuing sessions.
 */

import "server-only";
import type { Credentials, Signup } from "@/features/account/account-input";
import { accountIdentity, newSession } from "@/lib/auth";
import { workspaceDb } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/security/password";
import { lockAccount } from "@/lib/security/accountLock";
import { provisionPersonalWorkspace } from "./workspace-access";

export async function registerAccount(input: Signup, previousToken?: string, userAgent?: string | null) {
  const passwordHash = await hashPassword(input.password);
  return workspaceDb().$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { name: input.name, email: input.email, passwordHash }, select: accountIdentity,
    });
    await provisionPersonalWorkspace(tx, user.id);
    const session = await newSession(tx, user.id, previousToken, userAgent);
    return { user, session };
  });
}

export async function loginAccount(input: Credentials, previousToken?: string, userAgent?: string | null) {
  const db = workspaceDb();
  const account = await db.user.findUnique({
    where: { email: input.email }, select: { ...accountIdentity, passwordHash: true },
  });
  const verified = await verifyPassword(input.password, account?.passwordHash);
  if (!account || !verified) return null;

  const user = { id: account.id, name: account.name, email: account.email };
  return db.$transaction(async (tx) => {
    if (!(await lockAccount(tx, user.id))) return null;
    // A reset or password change during verification must not allow the old password to issue a session.
    const latest = await tx.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    if (latest?.passwordHash !== account.passwordHash) return null;
    return { user, session: await newSession(tx, user.id, previousToken, userAgent) };
  });
}
