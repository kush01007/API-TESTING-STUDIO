/** Purpose: Authenticates outbound agents and leases a single encrypted request per device. */
import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma, type LocalJob } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";
import { encryptEnvironmentSecret, decryptEnvironmentSecret, type EncryptedSecret } from "@/lib/security/environment-secrets";
import { hashOpaqueToken } from "@/lib/security/opaqueToken";
import { nameOf } from "@/features/workspace/workspace-data";
import { agentTypes, agentVersion, heartbeatMs, leaseMs, permits, sign, signed, uuid, type Permissions, type Task, type LocalScope } from "@/engine/local/protocol";
import { workspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import { checkCiCredential } from "./ci-credentials";

const denied = () => jsonResponse({ message: "Device authorization expired or was revoked. Pair again." }, 401);
const disconnected = () => jsonResponse({ message: "Device disconnected. Start the Local Agent again." }, 409);
const cleared = { payload: Prisma.DbNull, result: Prisma.DbNull };

const deviceSelection = { id: true, userId: true, name: true, platform: true, version: true, session: true,
  lastSeen: true, expiresAt: true, permissions: true } as const;

export async function authorizedDevice(tx: WorkspaceTransaction, scope: Pick<LocalScope, "userId" | "deviceId" | "workspaceId" | "projectId" | "kind" | "source">, online = true) {
  const device = await tx.localDevice.findFirst({ where: { id: scope.deviceId, userId: scope.userId,
    expiresAt: { gt: new Date() }, version: agentVersion }, select: deviceSelection });
  if (!device || !device.permissions || !permits(device.permissions as Permissions, scope))
    throw jsonResponse({ message: "This Local Agent is unavailable or has not approved this project and execution type." }, 403);
  if (online && (!device.session || !device.lastSeen || Date.now() - +device.lastSeen >= heartbeatMs)) throw disconnected();
  return device;
}

async function stillAuthorized(tx: WorkspaceTransaction, job: LocalJob) {
  const { userId, workspaceId, projectId, sessionId, source } = job;
  const [control] = await tx.$queryRaw<{ blocked: boolean }[]>`SELECT EXISTS (SELECT 1 FROM "OutboundSuspension"
    WHERE (scope,subject) IN (('global','*'),('account',${userId}),('workspace',${workspaceId}))) AS blocked`;
  if (control?.blocked) return false;
  await workspaceAccess(tx, workspaceId, userId, "edit");
  if (!await tx.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } })) return false;
  const now = new Date();
  if (source === "LOCAL") return !!await tx.session.findFirst({ where: { id: sessionId, userId, expiresAt: { gt: now } }, select: { id: true } });
  const run = await tx.ciJob.findFirst({ where: { id: sessionId, workspaceId, projectId, source,
    state: "RUNNING", cancelRequested: false, leaseUntil: { gt: now } }, select: { credentialId: true } });
  if (!run) return false;
  if (source === "SCHEDULED") {
    const occurrence = await tx.scheduleRun.findFirst({ where: { id: sessionId, workspaceId, projectId, state: "RUNNING" }, select: { scheduleId: true } });
    return !!occurrence && !!await tx.testSchedule.findFirst({ where: { id: occurrence.scheduleId, actorId: userId,
      projectId, workspaceId, localDeviceId: job.deviceId }, select: { id: true } });
  }
  if (!run.credentialId) return false;
  await checkCiCredential(tx, { id: run.credentialId, workspaceId, projectId, ownerId: userId }, true);
  return true;
}

function policy(value: unknown): Permissions {
  const p = value as Permissions;
  if (!p || !Array.isArray(p.origins) || !p.origins.length || p.origins.length > 16 ||
      !p.origins.every((s) => typeof s === "string" && s.length <= 300 && /^https?:\/\/[^@/?#]+$/.test(s)) ||
      !Array.isArray(p.types) || !p.types.length || p.types.length > 6 || !p.types.every((s) => agentTypes.some((type) => s === type)) ||
      typeof p.headless !== "boolean" || (p.workspace !== undefined && !uuid(p.workspace)) || (p.project !== undefined && !uuid(p.project)) ||
      (p.headless && (!p.workspace || !p.project))) throw denied();
  return { origins: p.origins, types: p.types, headless: p.headless, workspace: p.workspace, project: p.project };
}

export async function agentMessage(token: string, body: Record<string, unknown>) {
  const digest = hashOpaqueToken(token);
  if (!digest) throw denied();
  const db = workspaceDb();
  const now = new Date();
  const action = body.action;
  if (action === "claim") {
    const code = hashOpaqueToken(body.code);
    if (!code || body.version !== agentVersion || !["win32", "darwin", "linux"].includes(String(body.platform))) throw denied();
    const pair = await db.localPairing.findFirst({ where: { digest: code, expiresAt: { gt: now }, proof: null } });
    if (!pair) throw denied();
    const id = pair.replacesId ?? pair.id;
    const claimed = await db.localPairing.updateMany({ where: { id: pair.id, proof: null, expiresAt: { gt: now } }, data: {
      proof: digest, name: nameOf(body.name), platform: String(body.platform), version: agentVersion,
      credential: encryptEnvironmentSecret(token, id, pair.userId),
    } });
    if (!claimed.count) throw denied();
    return { proof: digest, id };
  }
  const device = await db.localDevice.findFirst({ where: { digest, expiresAt: { gt: now }, user: { emailVerifiedAt: { not: null },
    OR: [{ passwordHash: { not: null } }, { googleSubject: { not: null } }] } }, select: deviceSelection });
  if (!device) {
    if (action === "status" && await db.localPairing.findFirst({ where: { proof: digest, expiresAt: { gt: now } }, select: { id: true } }))
      return { pending: true };
    throw denied();
  }
  const { id, userId } = device;
  const where = { id, userId, digest, expiresAt: { gt: now } };
  if (action !== "status" && action !== "remove" && device.version !== agentVersion) throw denied();
  if (action === "status") return { id, userId, name: device.name, expiresAt: device.expiresAt, version: device.version,
    connected: !!device.session && !!device.lastSeen && +now - +device.lastSeen < heartbeatMs, permissions: device.permissions };
  if (action === "remove") {
    await db.localDevice.delete({ where });
    return { ok: true };
  }
  if (action === "start") {
    if (body.version !== agentVersion || !uuid(body.session)) throw denied();
    const permissions = policy(body.permissions);
    if (permissions.headless && permissions.types.some((type) => type === "assert" || type === "case")) throw denied();
    if (permissions.workspace) {
      await workspaceAccess(db, permissions.workspace, userId, "edit");
      if (permissions.project && !await db.project.findFirst({ where: { id: permissions.project, workspaceId: permissions.workspace } })) throw denied();
    }
    await db.$transaction(async (tx) => {
      const changed = await tx.localDevice.updateMany({ where: { ...where, OR: [{ session: null }, { session: body.session as string },
        { lastSeen: { lt: new Date(+now - heartbeatMs) } }] }, data: { session: body.session as string, lastSeen: now, permissions } });
      if (!changed.count) throw jsonResponse({ message: "Device already connected. Stop it before starting a new session." }, 409);
      if (device.session !== body.session) await tx.localJob.deleteMany({ where: { deviceId: id } });
    });
    return { id, userId };
  }
  if (action === "stop") {
    await db.$transaction(async (tx) => {
      await tx.localDevice.update({ where: { ...where, session: body.session ? String(body.session) : undefined }, data: { session: null } });
      await tx.localJob.deleteMany({ where: { deviceId: id } });
    });
    return { ok: true };
  }
  if (!uuid(body.session) || body.session !== device.session || !device.lastSeen || +now - +device.lastSeen >= heartbeatMs) throw disconnected();
  const session = body.session;
  const filter = { userId, deviceId: id };
  return db.$transaction(async (tx) => {
    const connected = await tx.localDevice.updateMany({ where: { ...where, session, lastSeen: { gt: new Date(+now - heartbeatMs) } }, data: { lastSeen: now } });
    if (!connected.count) throw disconnected();
    const jobs = tx.localJob;
    await jobs.deleteMany({ where: { ...filter, OR: [{ expiresAt: { lte: now } }, { state: "RUNNING", leaseUntil: { lte: now } }] } });
    const running = action !== "poll";
    if (running && (!uuid(body.id) || !uuid(body.lease) || !["renew", "finish"].includes(String(action)))) throw denied();
    const job = await jobs.findFirst({ where: { ...filter, state: running ? "RUNNING" : "QUEUED",
      ...(running ? { id: String(body.id), lease: String(body.lease), leaseUntil: { gt: now } } : {}) }, orderBy: { createdAt: "asc" } });
    if (!job) return running ? { cancelled: true } : { idle: true };
    if (!permits(device.permissions as Permissions, job) || !await stillAuthorized(tx, job).catch(() => false)) {
      await jobs.update({ where: { id: job.id }, data: { state: "CANCELLED", ...cleared } });
      return { cancelled: true };
    }
    if (+job.expiresAt <= Date.now() || running && (!job.leaseUntil || +job.leaseUntil <= Date.now())) {
      await jobs.delete({ where: { id: job.id } });
      return { cancelled: true };
    }
    const leaseUntil = new Date(Math.min(+job.expiresAt, Date.now() + leaseMs));
    if (action === "finish") {
      if (!signed(token, [job.id, session, job.lease, body.result], body.signature)) throw denied();
      const result = encryptEnvironmentSecret(JSON.stringify(body.result), job.id, job.lease!);
      await jobs.update({ where: { id: job.id }, data: { state: "DONE", result } });
      return { ok: true };
    }
    if (running) {
      await jobs.update({ where: { id: job.id }, data: { leaseUntil } });
      return { ok: true };
    }
    // The device row lock serializes claims, stops and rotations across Studio instances.
    if (await jobs.count({ where: { ...filter, state: "RUNNING" } })) return { idle: true };
    const lease = randomUUID();
    const task: Task = { id: job.id, session, lease, expires: +job.expiresAt, userId, deviceId: id, workspaceId: job.workspaceId,
      projectId: job.projectId, sessionId: job.sessionId, executionId: job.executionId, source: job.source, kind: job.kind,
      request: JSON.parse(decryptEnvironmentSecret(job.payload as EncryptedSecret, job.id, id)) };
    await jobs.update({ where: { id: job.id }, data: { state: "RUNNING", lease, leaseUntil, payload: Prisma.DbNull } });
    return { task, signature: sign(token, task) };
  });
}
