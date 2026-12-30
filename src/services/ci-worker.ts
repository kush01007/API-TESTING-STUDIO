/** Purpose: Runs one durable execution at a time with fenced claims, renewal and graceful shutdown. */

import "server-only";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { observe } from "@/lib/operations";
import type { CiJob } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { storedJson } from "./automation.service";
import { CiRunError, executeCiJob } from "./ci-execute";
import { ciRuntime, claimCiJob, sweepCiJobs } from "./ci-jobs";
import { dispatchSchedules, finishScheduleRun, reconcileScheduledRuns, scheduledJob } from "./schedule-queue";
import { retainMonitorRecords } from "./monitor-samples";
import { deliverAlert, sweepAlerts } from "./alert-worker";
import { contractGates } from "./contracts";

const finishState: Record<string, string> = { PASS: "PASSED", FAIL: "FAILED", ERROR: "ERROR", CANCELLED: "CANCELLED", SKIPPED: "ERROR" };
const unknownOutcome = "The execution stopped before its result was recorded. Review the target before rerunning.";
const log = (event: string) => console.error(JSON.stringify({ component: "studio-ci-worker", event }));

async function processJob(job: CiJob, shutdown: AbortSignal) {
  const db = workspaceDb();
  if (scheduledJob(job.source)) await db.scheduleRun.updateMany({ where: { id: job.id, state: "QUEUED" },
    data: { state: "RUNNING", startedAt: job.startedAt } });
  const stop = new AbortController();
  const identity = { id: job.id, leaseToken: job.leaseToken, state: "RUNNING" };
  let progress = 0;
  let done = false;
  let safety: NodeJS.Timeout | undefined;
  const safetyDeadline = () => {
    clearTimeout(safety);
    safety = setTimeout(() => stop.abort(new CiRunError(unknownOutcome)), 12_000);
    safety.unref();
  };
  safetyDeadline();
  async function renew() {
    while (!done && !stop.signal.aborted) {
      await pause(1_500);
      if (done) return;
      try {
        const rows = await db.$queryRaw<{ cancelRequested: boolean }[]>`
          UPDATE "CiJob" SET "leaseUntil"=now()+interval '20 seconds', progress=${progress}::int
          WHERE id=${job.id}::uuid AND "leaseToken"=${job.leaseToken}::uuid AND state='RUNNING' AND "leaseUntil">now()
          RETURNING "cancelRequested"
        `;
        if (!rows.length) stop.abort(new CiRunError(unknownOutcome));
        else if (rows[0].cancelRequested) stop.abort();
        else safetyDeadline();
      } catch { stop.abort(new CiRunError(unknownOutcome)); }
    }
  }
  const heartbeat = renew();
  try {
    const result = await executeCiJob(job, AbortSignal.any([shutdown, stop.signal]), (value) => { progress = value; });
    await db.$transaction(async (tx) => {
      // Own the row until both retained evidence and the final queue state commit.
      const [current] = await tx.$queryRaw<{ cancelRequested: boolean }[]>`
        SELECT "cancelRequested" FROM "CiJob" WHERE id=${job.id}::uuid AND "leaseToken"=${job.leaseToken}::uuid
          AND state='RUNNING' AND "leaseUntil">now() FOR UPDATE
      `;
      if (!current) return;
      const historyId = await result.history(tx);
      const record = historyId ? await tx.testRun.findFirst({ where: { id: historyId, projectId: job.projectId }, select: {
        status: true, localDeviceName: true, contractChecks: { select: { status: true, operation: true, position: true, versionId: true, issues: true } },
      } }) : null;
      const gates = job.source === "CLI" || job.source === "GITHUB" ? await contractGates(tx, job.workspaceId, job.projectId, false) : [];
      const outcome = record?.status ?? result.status;
      const state = current.cancelRequested ? "CANCELLED" : shutdown.aborted ? "ERROR"
        : outcome === "PASS" && gates.some((item) => item.breaking) ? "FAILED" : finishState[outcome] ?? "ERROR";
      const payload = { ...(record?.localDeviceName ? { message: "Local Agent execution. Raw evidence is private.", device: record.localDeviceName } : result.result), ...(current.cancelRequested && { message: "Cancellation was requested." }),
        ...(gates.length && { contractGates: gates }),
        ...(record?.contractChecks.length && { contracts: record.contractChecks }) };
      const serialized = JSON.stringify(payload);
      await tx.ciJob.updateMany({ where: identity, data: { state, progress, historyId, finishedAt: new Date(),
        result: Buffer.byteLength(serialized) <= 1024 * 1024 ? storedJson(payload) : { message: "Open the retained History run for the captured results.", contracts: storedJson(record?.contractChecks ?? []) } } });
      await finishScheduleRun(tx, job, state, { historyId, retrySafe: !shutdown.aborted && !stop.signal.aborted,
        sample: !shutdown.aborted && !stop.signal.aborted && "sample" in result ? result.sample : undefined,
        message: state === "FAILED" ? "The target returned a failing result. Open History for evidence." : state === "ERROR" ? "Execution ended with an error. Open History for evidence." : undefined });
    }, { timeout: 12_000 });
  } catch (error) {
    const current = await db.ciJob.findFirst({ where: identity, select: { cancelRequested: true } });
    if (!current) return;
    if (job.source !== "MONITORING" && error instanceof Response && error.status === 429 && !current.cancelRequested && !shutdown.aborted && job.expiresAt > new Date()) {
      // Admission rejected this run before any outbound request was attempted.
      await db.$transaction(async (tx) => {
        const next = await tx.ciJob.updateMany({ where: { ...identity, cancelRequested: false, leaseUntil: { gt: new Date() } },
          data: { state: "QUEUED", leaseUntil: new Date(Date.now() + 3_000), leaseToken: null } });
        if (next.count && scheduledJob(job.source)) await tx.scheduleRun.updateMany({ where: { id: job.id }, data: { state: "QUEUED" } });
      });
      return;
    }
    const message = current.cancelRequested ? "Execution cancelled." : shutdown.aborted ? unknownOutcome :
      job.source === "MONITORING" && error instanceof Response && error.status === 429 ? "Studio capacity or quota prevented this check." :
      error instanceof CiRunError ? error.message : error instanceof Response ? "Execution access was revoked or the saved environment changed." :
      "Execution failed. Verify the saved definition, environment and worker configuration.";
    await db.$transaction(async (tx) => {
      const state = current.cancelRequested ? "CANCELLED" : "ERROR";
      const finished = await tx.ciJob.updateMany({ where: { ...identity, leaseUntil: { gt: new Date() } }, data: {
        state, progress, finishedAt: new Date(), input: {}, result: { message },
      } });
      if (finished.count) await finishScheduleRun(tx, job, state, { message });
    }, { timeout: 12_000 });
    if (!current.cancelRequested) log("job-error");
  } finally {
    done = true;
    clearTimeout(safety);
    await heartbeat;
    clearTimeout(safety);
  }
}

export async function runCiWorker(signal: AbortSignal, workspaceId?: string) {
  if (!ciRuntime()) throw new CiRunError("Configure PostgreSQL controls, the environment key and required egress before starting a worker.");
  const days = Number(process.env.STUDIO_CI_RETENTION_DAYS ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > 30) throw new CiRunError("Use a job retention period from 1 to 30 days.");
  const id = randomUUID();
  const db = workspaceDb();
  let lastSweep = 0;
  let idleCycles = 0;
  let lastRetention = 0;
  const ready = () => db.ciWorker.upsert({ where: { id }, create: { id, workspaceId, readyUntil: new Date(Date.now() + 15_000) },
    update: { readyUntil: new Date(Date.now() + 15_000) } });
  await ready();
  const timer = setInterval(() => {
    if (!signal.aborted) void ready().catch(() => log("readiness-store-error"));
  }, 5_000);
  console.log("Studio execution worker ready.");
  try {
    while (!signal.aborted) {
      try {
        if (Date.now() - lastSweep > 30_000) {
          await sweepCiJobs(days, workspaceId);
          await reconcileScheduledRuns(workspaceId);
          const [health] = await db.$queryRaw<{ depth: number; oldestMs: number; workers: number; agents: number }[]>`
            SELECT count(*)::int AS depth, coalesce(extract(epoch FROM now() - min("createdAt")) * 1000,0)::int AS "oldestMs",
              (SELECT count(*)::int FROM "CiWorker" WHERE "readyUntil">now() AND
                (${workspaceId ?? null}::uuid IS NULL OR "workspaceId"=${workspaceId ?? null}::uuid)) AS workers,
              (SELECT count(*)::int FROM "LocalDevice" WHERE session IS NOT NULL AND "expiresAt">now() AND
                "lastSeen">now()-interval '15 seconds' AND (${workspaceId ?? null}::uuid IS NULL OR
                permissions->>'workspace'=${workspaceId ?? null}::text)) AS agents
            FROM "CiJob" WHERE state='QUEUED' AND "expiresAt">now() AND
              (${workspaceId ?? null}::uuid IS NULL OR "workspaceId"=${workspaceId ?? null}::uuid)
          `.catch(() => []);
          if (health) console.info(JSON.stringify({ component: "studio-worker-health", ...health }));
          lastSweep = Date.now();
        }
        if (Date.now() - lastRetention > 600_000) { await retainMonitorRecords(workspaceId); await sweepAlerts(workspaceId); lastRetention = Date.now(); }
        await dispatchSchedules(workspaceId);
        const job = await claimCiJob(workspaceId);
        if (job) {
          const started = performance.now();
          await processJob(job, signal);
          observe("worker", performance.now() - started);
        }
        const delivered = await deliverAlert(workspaceId, signal);
        if (!job && !delivered) await pause(Math.min(5000, 2000 + idleCycles++ * 500), undefined, { signal }).catch(() => {});
        else idleCycles = 0;
      } catch { log("queue-store-error"); await pause(2_000); }
    }
  } finally {
    clearInterval(timer);
    await db.ciWorker.deleteMany({ where: { id } }).catch(() => {});
    await db.$disconnect();
  }
}
