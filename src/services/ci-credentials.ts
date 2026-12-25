/** Purpose: Issues and verifies scoped personal and workspace automation credentials. */

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { idOf, nameOf, object } from "@/features/workspace/workspace-data";
import type { CiCredential } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";
import { inWorkspace, workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export function issueCiSecret() {
  const secret = "studio_ci_" + randomBytes(32).toString("base64url");
  return { secret, hash: digest(secret), prefix: secret.slice(0, 16) };
}

export const credentialSelect = {
  id: true, projectId: true, ownerId: true, name: true, prefix: true, permission: true,
  createdAt: true, expiresAt: true, lastUsedAt: true, revokedAt: true,
} as const;

export async function checkCiCredential(tx: WorkspaceTransaction, token: Pick<CiCredential, "id" | "workspaceId" | "projectId" | "ownerId">, executes: boolean) {
  const actor = token.ownerId ?? token.workspaceId;
  const [row] = await tx.$queryRaw<{ valid: boolean }[]>`
    SELECT studio_ci_authorized(${token.id}::uuid, ${actor}::uuid, ${token.workspaceId}::uuid, ${token.projectId}::uuid, ${executes}) AS valid
  `;
  if (!row?.valid) throw jsonResponse({ message: "The credential is expired, revoked, suspended or lacks access." }, 403);
}

export async function authenticateCi(request: Request) {
  const bearer = /^Bearer (studio_ci_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) throw jsonResponse({ message: "Provide a Studio access token." }, 401);
  const db = workspaceDb();
  const token = await db.ciCredential.findUnique({ where: { hash: digest(bearer) }, select: { ...credentialSelect, workspaceId: true } });
  if (!token) throw jsonResponse({ message: "The Studio access token is invalid." }, 401);
  await checkCiCredential(db, token, false);
  const cutoff = new Date(Date.now() - 60 * 60_000);
  if (!token.lastUsedAt || token.lastUsedAt < cutoff) {
    await db.$transaction(async (tx) => {
      const touched = await tx.ciCredential.updateMany({ where: { id: token.id, revokedAt: null,
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: cutoff } }] }, data: { lastUsedAt: new Date() } });
      if (touched.count) await tx.ciCredentialEvent.create({ data: { credentialId: token.id,
        workspaceId: token.workspaceId, actorId: token.ownerId, action: "used" } });
    });
  }
  return token;
}

export type CiIdentity = Awaited<ReturnType<typeof authenticateCi>>;

export function listCiCredentials(workspaceId: string, userId: string) {
  return inWorkspace(workspaceId, userId, "view", (tx, access) => tx.ciCredential.findMany({
    where: { workspaceId, OR: [{ ownerId: userId }, ...(access.role === "OWNER" ? [{ ownerId: null }] : [])] },
    select: credentialSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
  }));
}

export function manageCiCredential(workspaceId: string, userId: string, input: unknown) {
  const body = object(input);
  if (body.action !== "create" && body.action !== "rotate" && body.action !== "revoke") {
    throw jsonResponse({ message: "Choose a supported credential action." }, 400);
  }
  return inWorkspace(workspaceId, userId, "view", async (tx, access) => {
    const previous = body.action !== "create" ? await tx.ciCredential.findFirst({
      where: { id: idOf(body.id), workspaceId,
        OR: [{ ownerId: userId }, ...(access.role === "OWNER" ? [{ ownerId: null }] : [])] },
      select: credentialSelect,
    }) : null;
    if (body.action !== "create" && !previous) throw workspaceNotFound();
    const audit = (id: string, action: string) => tx.ciCredentialEvent.create({ data: { credentialId: id, workspaceId, actorId: userId, action } });
    if (body.action === "revoke" && previous) {
      const { count } = await tx.ciCredential.updateMany({ where: { id: previous.id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (count) await audit(previous.id, "revoked");
      return { revoked: true };
    }
    const team = previous ? previous.ownerId === null : body.type === "workspace";
    if (!previous && body.type !== "workspace" && body.type !== "personal") throw jsonResponse({ message: "Choose a token type." }, 400);
    const permission = previous?.permission ?? body.permission;
    if (permission !== "READ" && permission !== "EXECUTE") throw jsonResponse({ message: "Choose a permission." }, 400);
    if (team ? access.type !== "TEAM" || access.role !== "OWNER" : permission === "EXECUTE" && access.role === "VIEWER") {
      throw jsonResponse({ message: "Your workspace role cannot issue this token." }, 403);
    }
    const projectId = previous?.projectId ?? idOf(body.projectId);
    if (!await tx.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } })) throw workspaceNotFound();
    const days = body.days;
    if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 90) throw jsonResponse({ message: "Choose an expiration from 1 to 90 days." }, 400);
    if (await tx.ciCredential.count({ where: { workspaceId, revokedAt: null, expiresAt: { gt: new Date() } } }) >= 100 && !previous) {
      throw jsonResponse({ message: "This workspace has reached its active credential limit." }, 429);
    }
    if (previous) {
      const { count } = await tx.ciCredential.updateMany({ where: { id: previous.id, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() } });
      if (!count) throw jsonResponse({ message: "Only a current credential can be rotated." }, 409);
      await audit(previous.id, "rotated");
    }
    const { secret, hash, prefix } = issueCiSecret();
    const credential = await tx.ciCredential.create({ data: { workspaceId, projectId, ownerId: team ? null : userId, createdBy: userId,
      name: previous?.name ?? nameOf(body.name), permission, hash, prefix, expiresAt: new Date(Date.now() + days * 86_400_000) }, select: credentialSelect });
    await audit(credential.id, previous ? "replacement" : "created");
    return { credential, secret };
  }, true);
}
