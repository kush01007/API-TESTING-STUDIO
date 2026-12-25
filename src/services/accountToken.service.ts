/** Purpose: Issues and consumes single-use email verification and password reset tokens. */

import "server-only";
import type { AccountTokenPurpose, Prisma } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { accountEmail } from "@/lib/email/account-email";
import { emailDeliveryConfigured, sendTransactionalEmail } from "@/lib/email/brevo";
import { appOrigin } from "@/lib/env";
import { lockAccount } from "@/lib/security/accountLock";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/security/opaqueToken";
import { hashPassword, verifyPassword } from "@/lib/security/password";

const details = {
  EMAIL_VERIFICATION: { minutes: 24 * 60, path: "/verify-email/confirm", message: "verify" },
  PASSWORD_RESET: { minutes: 30, path: "/reset-password", message: "reset" },
  PASSWORD_SETUP: { minutes: 15, path: "/reset-password", message: "setup" },
} as const;
const resendCooldownSeconds = 60;

function remainingCooldown(createdAt?: Date) {
  return createdAt ? Math.max(0, Math.ceil((createdAt.getTime() + resendCooldownSeconds * 1000 - Date.now()) / 1000)) : 0;
}

export function accountEmailConfigured() {
  return emailDeliveryConfigured() && Boolean(appOrigin());
}

export async function getVerificationOptions(userId: string) {
  const account = await workspaceDb().user.findUnique({
    where: { id: userId },
    select: { passwordHash: true, googleSubject: true, emailVerifiedAt: true,
      accountTokens: { where: { purpose: "EMAIL_VERIFICATION" }, select: { createdAt: true } } },
  });
  return {
    canCorrectEmail: Boolean(account?.passwordHash && !account.googleSubject && !account.emailVerifiedAt),
    cooldownSeconds: remainingCooldown(account?.accountTokens[0]?.createdAt),
  };
}

export async function sendAccountLink(userId: string, purpose: AccountTokenPurpose, expectedEmail?: string) {
  const origin = appOrigin();
  if (!origin || !emailDeliveryConfigured()) return { status: "unavailable", retryAfter: 0 } as const;
  const db = workspaceDb();
  const issued = await db.$transaction(async (tx) => {
    if (!(await lockAccount(tx, userId))) return { status: "unnecessary", retryAfter: 0 } as const;
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true, passwordHash: true, emailVerifiedAt: true, googleSubject: true },
    });
    if (!user || (expectedEmail && user.email !== expectedEmail) ||
        (purpose === "EMAIL_VERIFICATION" ? user.emailVerifiedAt : purpose === "PASSWORD_SETUP"
          ? !user.emailVerifiedAt || !user.googleSubject || user.passwordHash !== null : !user.passwordHash)) {
      return { status: "unnecessary", retryAfter: 0 } as const;
    }
    const previous = await tx.accountToken.findUnique({ where: { userId_purpose: { userId, purpose } }, select: { createdAt: true } });
    const now = new Date();
    const retryAfter = remainingCooldown(previous?.createdAt);
    if (retryAfter) return { status: "cooldown", retryAfter } as const;

    const token = newOpaqueToken();
    const tokenHash = hashOpaqueToken(token)!;
    const data = { tokenHash, email: user.email, createdAt: now, expiresAt: new Date(now.getTime() + details[purpose].minutes * 60_000) };
    await tx.accountToken.upsert({
      where: { userId_purpose: { userId, purpose } },
      create: { ...data, userId, purpose },
      update: data,
    });
    return { status: "issued", email: user.email, name: user.name, token } as const;
  });
  if (issued.status !== "issued") return issued;

  // Fragments stay out of HTTP URLs, access logs and ordinary link previews.
  const link = new URL(details[purpose].path, origin);
  if (purpose === "PASSWORD_SETUP") link.searchParams.set("setup", "1");
  link.hash = new URLSearchParams({ token: issued.token }).toString();
  const delivered = await sendTransactionalEmail(
    { email: issued.email, name: issued.name },
    accountEmail(details[purpose].message, issued.name, link),
  );
  // Keep the cooldown after a failed or ambiguous provider reply. The next send replaces this token.
  return { status: delivered ? "sent" : "unavailable", retryAfter: resendCooldownSeconds } as const;
}

export async function requestPasswordReset(email: string) {
  const user = await workspaceDb().user.findUnique({
    where: { email, passwordHash: { not: null } },
    select: { id: true },
  });
  if (user) await sendAccountLink(user.id, "PASSWORD_RESET", email);
}

async function findLiveToken(token: unknown, purpose: AccountTokenPurpose) {
  const hash = hashOpaqueToken(token);
  if (!hash) return null;
  return workspaceDb().accountToken.findUnique({
    where: { tokenHash: hash, purpose, expiresAt: { gt: new Date() } }, select: { userId: true, tokenHash: true, email: true },
  });
}

async function claimToken(tx: Prisma.TransactionClient, token: { tokenHash: string; userId: string; email: string }, purpose: AccountTokenPurpose) {
  const { tokenHash, userId, email } = token;
  const claimed = await tx.accountToken.deleteMany({ where: { tokenHash, userId, email, purpose, expiresAt: { gt: new Date() } } });
  return claimed.count === 1;
}

export async function confirmEmail(tokenHash: string, sessionUserId?: string, password?: string) {
  const db = workspaceDb();
  const token = await db.accountToken.findUnique({
    where: { tokenHash, purpose: "EMAIL_VERIFICATION" },
    select: { tokenHash: true, userId: true, email: true, expiresAt: true,
      user: { select: { email: true, emailVerifiedAt: true, passwordHash: true } } },
  });
  if (!token || token.user.email !== token.email || token.user.emailVerifiedAt) return "invalid";
  if (token.expiresAt.getTime() <= Date.now()) return "expired";

  const hasAccountSession = token.userId === sessionUserId;
  if (!hasAccountSession) {
    // A recipient must also prove they started the signup before its existing sessions gain workspace access.
    if (!token.user.passwordHash) return "google-session-required";
    if (!password) return "password-required";
    if (!(await verifyPassword(password, token.user.passwordHash))) return "incorrect-password";
  }

  return db.$transaction(async (tx) => {
    if (!(await lockAccount(tx, token.userId)) || !(await claimToken(tx, token, "EMAIL_VERIFICATION"))) return "invalid";
    const verified = await tx.user.updateMany({
      where: { id: token.userId, email: token.email, emailVerifiedAt: null,
        ...(!hasAccountSession && { passwordHash: token.user.passwordHash }) },
      data: { emailVerifiedAt: new Date() },
    });
    return verified.count === 1 ? "verified" : "invalid";
  });
}

export async function replaceForgottenPassword(token: unknown, password: string, setupUserId?: string) {
  const purpose = setupUserId ? "PASSWORD_SETUP" : "PASSWORD_RESET";
  const found = await findLiveToken(token, purpose);
  if (!found || setupUserId && found.userId !== setupUserId) return false;
  const passwordHash = await hashPassword(password);
  return workspaceDb().$transaction(async (tx) => {
    if (!(await lockAccount(tx, found.userId)) || !(await claimToken(tx, found, purpose))) return false;
    const changed = await tx.user.updateMany({
      where: { id: found.userId, email: found.email, ...(setupUserId
        ? { passwordHash: null, googleSubject: { not: null }, emailVerifiedAt: { not: null } }
        : { passwordHash: { not: null } }) }, data: { passwordHash },
    });
    if (!changed.count) return false;
    await tx.accountToken.deleteMany({ where: { userId: found.userId, purpose: "PASSWORD_RESET" } });
    await tx.session.deleteMany({ where: { userId: found.userId } });
    return true;
  });
}
