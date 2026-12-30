/** Purpose: Bridges the shared executor to a bounded, single-use encrypted device queue. */
import "server-only";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Prisma } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { encryptEnvironmentSecret, decryptEnvironmentSecret, type EncryptedSecret } from "@/lib/security/environment-secrets";
import { TransportError, type RequestTransport, MAX_RESPONSE_BYTES } from "@/engine/executor/requestExecutor";
import { failures, maxRequestMs, type LocalScope, type Reply } from "@/engine/local/protocol";
import { authorizedDevice } from "./local-agents";
import { jsonResponse } from "@/lib/http";

const unavailable = () => new TransportError("unavailable", failures.unavailable);

// A payload-free marker covers validation, pauses between suite requests and cancellation
// arriving before admission. The device lock orders these operations across server instances.
async function markExecution(scope: LocalScope, cancel: boolean) {
  const { userId, workspaceId, projectId, deviceId, executionId, sessionId, source, kind } = scope;
  const where = { userId, workspaceId, projectId, deviceId, executionId, sessionId };
  return workspaceDb().$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "LocalDevice" WHERE id = ${deviceId}::uuid AND "userId" = ${userId}::uuid FOR UPDATE`;
    if (!rows.length || !await tx.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } })) {
      throw jsonResponse({ message: failures.unavailable }, 409);
    }
    const now = new Date();
    await tx.localJob.deleteMany({ where: { deviceId, expiresAt: { lte: now } } });
    const existing = await tx.localJob.findFirst({ where, select: { state: true } });
    if (cancel && existing) {
      await tx.localJob.updateMany({ where, data: { state: "CANCELLED", payload: Prisma.DbNull, result: Prisma.DbNull } });
      return;
    }
    if (existing) throw jsonResponse({ message: existing.state === "CANCELLED" ? failures.cancelled : "Execution already started." }, 409);
    if (await tx.localJob.count({ where: { deviceId, state: { in: ["ACTIVE", "CANCELLED"] } } }) >= 60)
      throw jsonResponse({ message: failures["rate-limit"] }, 429);
    await tx.localJob.create({ data: { ...where, source, kind, state: cancel ? "CANCELLED" : "ACTIVE", expiresAt: new Date(+now + 125_000) } });
  });
}

export const cancelLocal = (scope: LocalScope) => markExecution(scope, true);
export const admitLocal = (scope: LocalScope) => markExecution(scope, false);

export function localExecution(scope: LocalScope) {
  let count = 0;
  const transport: RequestTransport = async ({ request, signal }) => {
    const db = workspaceDb();
    const id = randomUUID();
    const { deviceId, workspaceId, projectId, userId, source, executionId, sessionId, kind } = scope;
    const payload = JSON.stringify(request);
    if (++count > 100 || Buffer.byteLength(payload) > 2 * 1024 * 1024) throw new TransportError("request-limit", failures["request-limit"]);
    const expiresAt = new Date(Date.now() + Math.min(maxRequestMs, request.timeoutMs ?? 10_000));
    let queued = false;
    try {
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "LocalDevice" WHERE id = ${deviceId}::uuid AND "userId" = ${userId}::uuid FOR UPDATE`;
        await authorizedDevice(tx, scope);
        const now = new Date();
        await tx.localJob.deleteMany({ where: { deviceId, expiresAt: { lte: now } } });
        if (source === "LOCAL" && !await tx.localJob.findFirst({ where: { deviceId, userId, workspaceId, projectId,
          executionId, sessionId, state: "ACTIVE" }, select: { id: true } })) throw new TransportError("cancelled", failures.cancelled);
        if (await tx.localJob.count({ where: { deviceId, state: { in: ['QUEUED', 'RUNNING', 'DONE'] } } }) >= 4) throw new TransportError("rate-limit", failures["rate-limit"]);
        signal.throwIfAborted();
        await tx.localJob.create({ data: { id, userId, workspaceId, projectId, deviceId, source, executionId, sessionId, kind,
          expiresAt, state: "QUEUED", payload: encryptEnvironmentSecret(payload, id, deviceId) } });
      });
      queued = true;
      while (!signal.aborted) {
        const job = await db.localJob.findFirst({ where: { id, userId, deviceId, workspaceId, projectId },
          select: { state: true, result: true, lease: true, leaseUntil: true } });
        if (job?.state === "CANCELLED") throw new TransportError("cancelled", failures.cancelled);
        if (!job || (job.state === "RUNNING" && job.leaseUntil && +job.leaseUntil <= Date.now())) throw unavailable();
        if (job.state === "DONE" && job.lease && job.result) {
          const reply: Reply = JSON.parse(decryptEnvironmentSecret(job.result as EncryptedSecret, id, job.lease));
          if ("failure" in reply) {
            const code = reply.failure;
            throw new TransportError(code, failures[code] ?? failures.unavailable);
          }
          const body = Buffer.from(reply.body, "base64");
          if (body.length > MAX_RESPONSE_BYTES || !Number.isFinite(reply.durationMs) || reply.durationMs < 0 ||
              reply.durationMs > maxRequestMs || reply.status < 200 || reply.status > 599) throw unavailable();
          const response = new Response(request.method === "HEAD" || [204,205,304].includes(reply.status) ? null : body,
            { status: reply.status, headers: reply.headers });
          return { response, wireBytes: body.length, redirects: reply.redirects, durationMs: reply.durationMs, requestBytes: reply.bytes };
        }
        await delay(job.state === 'QUEUED' ? 650 : 350, undefined, { signal });
      }
      throw unavailable();
    } catch (error) {
      if (error instanceof TransportError) throw error;
      if (error instanceof Response && error.status === 403) throw new TransportError("unavailable", "Device permissions do not cover this execution.");
      throw unavailable();
    } finally {
      if (queued) await db.localJob.deleteMany({ where: { id, userId, deviceId } }).catch(() => undefined);
    }
  };
  return { transport, maxTimeoutMs: maxRequestMs };
}
