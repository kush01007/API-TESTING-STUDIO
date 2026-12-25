/** Purpose: Admits and renews hosted execution leases through shared PostgreSQL controls. */

import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { TransportError } from "@/engine/executor/requestExecutor";
import { jsonResponse } from "@/lib/http";
import type { ExternalConfiguration } from "./outbound-config";

export type ExecutionIdentity = { userId: string; workspaceId: string; executionSessionId: string };
export type ExecutionPermit = {
  beforeDns: (projectId: string, hostname: string) => Promise<void> | void;
  beforeConnect: (projectId: string, address: string) => Promise<void> | void;
};
type Lease = { userId: string; id: string; token: string; abort: AbortController; timer?: NodeJS.Timeout };
type Runtime = { active: Set<Lease>; poll?: NodeJS.Timeout; queued: number; logWindow: number; logCount: number; lastCleanup?: number };
const symbol = Symbol.for("studio.shared-outbound-runtime");
const shared = globalThis as typeof globalThis & { [symbol]?: Runtime };
const runtime: Runtime = shared[symbol] ??= { active: new Set(), queued: 0, logWindow: 0, logCount: 0 };

async function pruneOnCancellation() {
  const now = Date.now();
  if (runtime.lastCleanup !== undefined && now - runtime.lastCleanup < 60_000) return;
  runtime.lastCleanup = now;
  try {
    await coordinated("cleanup", () => workspaceDb().$queryRaw`
      SELECT CASE WHEN pg_try_advisory_xact_lock(742601, 1) THEN studio_outbound_cleanup()::text END AS cleaned
    `);
  } catch { /* Admission or a subsequent cancellation can retry cleanup. */ }
}

export function outboundEvent(event: string, outcome: string) {
  // Log only fixed categories and cap rejection logs under load.
  const minute = Math.floor(Date.now() / 60_000);
  if (runtime.logWindow !== minute) { runtime.logWindow = minute; runtime.logCount = 0; }
  if (runtime.logCount++ < 30) console.warn(JSON.stringify({ component: "outbound-execution", event, outcome }));
}

const unavailable = () => new TransportError("unavailable", "Shared execution controls are unavailable. Retry when the service recovers.");
function failure(decision: string) {
  if (decision === "cancelled") return new DOMException("Execution cancelled.", "AbortError");
  if (decision === "revoked") return new TransportError("unavailable", "External execution access was suspended or revoked.");
  if (decision === "rate") return new TransportError("rate-limit", "The execution quota was reached. Retry in the next minute.");
  if (decision === "budget") return new TransportError("rate-limit", "This run reached its outbound request budget. Use fewer steps or redirects.");
  return unavailable();
}

async function coordinated<T>(event: string, operation: () => Promise<T>) {
  if (runtime.queued >= 32) {
    outboundEvent(event, "backpressure");
    throw unavailable();
  }
  runtime.queued++;
  let timer: NodeJS.Timeout | undefined;
  // Keep a stuck database call charged until it settles, even after its caller times out.
  const pending = Promise.resolve().then(operation).finally(() => { runtime.queued--; });
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(unavailable()), 5_000);
    timer.unref();
  });
  try { return await Promise.race([pending, deadline]); }
  catch {
    outboundEvent(event, "store-error");
    throw unavailable();
  } finally { clearTimeout(timer); }
}

function armSafetyDeadline(lease: Lease, started: number) {
  clearTimeout(lease.timer);
  const remaining = 9000 - (performance.now() - started);
  if (remaining <= 0) lease.abort.abort(unavailable());
  else {
    lease.timer = setTimeout(() => lease.abort.abort(unavailable()), remaining);
    lease.timer.unref();
  }
}

function schedulePoll() {
  if (runtime.poll || ![...runtime.active].some(({ abort }) => !abort.signal.aborted)) return;
  runtime.poll = setTimeout(async () => {
    const active = [...runtime.active].filter(({ abort }) => !abort.signal.aborted);
    const started = performance.now();
    try {
      if (active.length) {
        const values = active.map(({ userId, id, token }, index) => Prisma.sql`(${index}::int, ${userId}::uuid, ${id}::uuid, ${token}::uuid)`);
        const rows = await coordinated("renew", () => workspaceDb().$queryRaw<{ i: number; decision: string }[]>`
          -- Serialize renewal with the admission count so an expiring lease cannot be revived behind it.
          WITH admission_lock AS MATERIALIZED (SELECT pg_advisory_xact_lock(742601, 1))
          SELECT v.i, studio_outbound_renew(v.actor, v.execution, v.token) AS decision
          FROM admission_lock CROSS JOIN (VALUES ${Prisma.join(values)}) AS v(i, actor, execution, token)
        `);
        const decisions = new Map(rows.map(({ i, decision }) => [i, decision]));
        active.forEach((lease, i) => {
          if (!runtime.active.has(lease) || lease.abort.signal.aborted) return;
          const decision = decisions.get(i);
          if (decision === "ok") armSafetyDeadline(lease, started);
          else {
            outboundEvent("renew", decision ?? "missing");
            lease.abort.abort(failure(decision ?? "missing"));
          }
        });
      }
    } catch (error) {
      for (const lease of active) lease.abort.abort(error);
    } finally {
      runtime.poll = undefined;
      schedulePoll();
    }
  }, 1500);
  runtime.poll.unref();
}

export async function reserveSharedExecution(actor: ExecutionIdentity, id: string, config: ExternalConfiguration): Promise<{
  signal: AbortSignal; permit?: ExecutionPermit; release?: () => Promise<void>;
}> {
  const { limits } = config;
  const token = randomUUID();
  const started = performance.now();
  const [result] = await coordinated("reserve", () => workspaceDb().$queryRaw<{ decision: string }[]>`
    SELECT studio_outbound_start(${actor.userId}::uuid, ${actor.workspaceId}::uuid, ${actor.executionSessionId}::uuid,
      ${id}::uuid, ${token}::uuid,
      ARRAY[${limits.GLOBAL_CONCURRENT}, ${limits.ACCOUNT_CONCURRENT}, ${limits.WORKSPACE_CONCURRENT}]::int[],
      ARRAY[${limits.GLOBAL_HOPS_PER_MINUTE}, ${limits.ACCOUNT_HOPS_PER_MINUTE}, ${limits.WORKSPACE_HOPS_PER_MINUTE}]::int[],
      ${limits.RUN_MS}::int, ${limits.RETENTION_HOURS}::int) AS decision
  `);
  const decision = result?.decision;
  if (decision !== "ok") {
    outboundEvent("reserve", decision ?? "missing");
    if (decision === "cancelled") return { signal: AbortSignal.abort(failure(decision)) };
    if (decision === "duplicate") throw jsonResponse({ message: "This execution identifier was already used. Open History or start a new execution." }, 409);
    if (decision === "revoked") throw jsonResponse({ message: failure(decision).message }, 423);
    if (decision === "rate" || decision === "concurrency") throw jsonResponse({
      message: decision === "rate" ? failure(decision).message : "Too many executions are active. Wait for an execution to finish.",
    }, 429, { "Retry-After": decision === "rate" ? "60" : "3" });
    throw unavailable();
  }
  const lease: Lease = { id, token, userId: actor.userId, abort: new AbortController() };
  runtime.active.add(lease);
  armSafetyDeadline(lease, started);
  schedulePoll();

  async function debit(projectId: string, hostname: string | null, address: string | null) {
    lease.abort.signal.throwIfAborted();
    try {
      const [charged] = await coordinated("admit-hop", () => workspaceDb().$queryRaw<{ decision: string }[]>`
        SELECT studio_outbound_hop(${actor.userId}::uuid, ${id}::uuid, ${token}::uuid, ${projectId}::uuid, ${hostname}::text, ${address}::inet,
          ARRAY[${limits.GLOBAL_HOPS_PER_MINUTE}, ${limits.ACCOUNT_HOPS_PER_MINUTE}, ${limits.WORKSPACE_HOPS_PER_MINUTE},
            ${limits.DESTINATION_HOPS_PER_MINUTE}]::int[], ${limits.HOPS_PER_RUN}::int) AS decision
      `);
      if (charged?.decision !== "ok") {
        outboundEvent("admit-hop", charged?.decision ?? "missing");
        throw failure(charged?.decision ?? "missing");
      }
    } catch (error) {
      lease.abort.abort(error);
      throw error;
    }
  }
  const permit: ExecutionPermit = {
    beforeDns: (projectId, hostname) => debit(projectId, hostname, null),
    beforeConnect: (projectId, address) => debit(projectId, null, address),
  };
  return { signal: lease.abort.signal, permit, async release() {
    runtime.active.delete(lease);
    clearTimeout(lease.timer);
    // A failed release leaves a bounded lease and a deduplication record.
    try {
      await coordinated("release", () => workspaceDb().$executeRaw`
        UPDATE "OutboundExecution" SET "active" = false WHERE "userId" = ${actor.userId}::uuid AND "id" = ${id}::uuid AND "leaseToken" = ${token}::uuid
      `);
    } catch { /* Expiry frees the slot when the database recovers. */ }
  } };
}

export async function cancelSharedExecution(actor: { userId: string; workspaceId: string }, id: string) {
  const [result] = await coordinated("cancel", () => workspaceDb().$queryRaw<{ decision: string }[]>`
    SELECT studio_outbound_cancel(${actor.userId}::uuid, ${actor.workspaceId}::uuid, ${id}::uuid) AS decision
  `);
  if (result?.decision === "rate") throw jsonResponse({ message: "Cancellation limit reached. Wait briefly before retrying." }, 429);
  if (result?.decision === "ok") await pruneOnCancellation();
  return result?.decision === "ok";
}
