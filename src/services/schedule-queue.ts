/** Purpose: Dispatches bounded schedule occurrences into the existing leased execution queue. */

import "server-only";
import { randomUUID } from "node:crypto";
import type { CiJob, TestSchedule } from "@/generated/prisma/client";
import type { ScheduleKind, ScheduleRules } from "@/features/workspace/schedule-data";
import type { HealthObservation, HealthOutcome } from "@/features/workspace/monitor-data";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";
import { encryptEnvironmentSecret } from "@/lib/security/environment-secrets";
import { workspacePermitted } from "@/lib/security/outbound-config";
import { storedJson } from "./automation.service";
import { ciRuntime, executionQueueLock, queueExpiry } from "./ci-jobs";
import { dueScheduleRun, nextScheduleRun } from "./schedule-clock";
import { scheduleEnvironment, scheduleTarget } from "./schedule-target";
import { lockWorkspace, workspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import { recordMonitorSample } from "./monitor-samples";
import { inMaintenance } from "./monitor-health";
import { monitorDefinition, monitorLimits, monitoredTarget } from "./monitor-target";

const pendingStates = ["QUEUED", "RUNNING"];
export const scheduledJob = (source: string) => source === "SCHEDULED" || source === "MONITORING";
type Occurrence = { id: string; intendedAt: Date; trigger: "clock" | "manual"; attempt: number };
const expected = (error: unknown) => error instanceof Response || error instanceof WorkspaceInputError ||
  Boolean(error && typeof error === "object" && "code" in error && error.code === "P2025");

function occurrenceData(row: TestSchedule, occurrence: Occurrence) {
  return { ...occurrence, workspaceId: row.workspaceId, projectId: row.projectId, scheduleId: row.id, scheduleName: row.name,
    targetRevision: row.targetRevision, environmentName: row.environmentName, scheduleRevision: row.revision, purpose: row.purpose };
}

export async function checkedScheduleInput(tx: WorkspaceTransaction, row: TestSchedule) {
  const config = ciRuntime();
  if (!config || !workspacePermitted(config, row.workspaceId)) throw jsonResponse({ message: "Hosted execution is unavailable in this workspace." }, 503);
  await workspaceAccess(tx, row.workspaceId, row.actorId, row.allowWrites ? "admin" : "edit");
  const [check] = await tx.$queryRaw<{ allowed: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM "User" WHERE id=${row.actorId}::uuid AND "emailVerifiedAt" IS NOT NULL
      AND ("passwordHash" IS NOT NULL OR "googleSubject" IS NOT NULL)) AND NOT EXISTS (
      SELECT 1 FROM "OutboundSuspension" WHERE (scope,subject) IN
        (('global','*'),('account',${row.actorId}),('workspace',${row.workspaceId}))) AS allowed
  `;
  if (!check?.allowed) throw jsonResponse({ message: "The schedule author or workspace cannot execute hosted requests." }, 403);
  const target = row.purpose === "MONITOR" ? await monitoredTarget(tx, row) : await scheduleTarget(tx, row.workspaceId, row.projectId, row.targetKind as ScheduleKind, row.targetId);
  const environment = await scheduleEnvironment(tx, row.projectId, row.environmentId);
  if (target.revision !== row.targetRevision || (environment?.revision ?? null) !== row.environmentRevision || !target.readOnly && !row.allowWrites) {
    throw jsonResponse({ message: "The saved target or environment changed. Edit and save the schedule to approve the current revisions." }, 409);
  }
  return { ...target.input, environment, localDeviceId: row.localDeviceId ?? undefined };
}

async function recordSkipped(tx: WorkspaceTransaction, row: TestSchedule, occurrence: Occurrence, message: string, outcome: HealthOutcome = "UNKNOWN") {
  const result = await tx.scheduleRun.create({ data: { ...occurrenceData(row, occurrence), state: "SKIPPED", message, finishedAt: new Date() } });
  if (row.purpose === "MONITOR") await recordMonitorSample(tx, result, { outcome, message });
  return result;
}

export async function enqueueSchedule(tx: WorkspaceTransaction, row: TestSchedule, occurrence: Occurrence) {
  const existing = await tx.scheduleRun.findUnique({ where: { id: occurrence.id } });
  if (existing) {
    if (existing.scheduleId !== row.id || existing.projectId !== row.projectId) throw jsonResponse({ message: "Use a new run identifier." }, 409);
    return existing;
  }
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${executionQueueLock}::int, 1)::text`;
  if (await tx.scheduleRun.count({ where: { scheduleId: row.id, state: { in: pendingStates } } })) {
    if (occurrence.trigger === "manual") throw jsonResponse({ message: "This schedule already has an execution queued or running." }, 409);
    return recordSkipped(tx, row, occurrence, "Skipped because an earlier execution was still active.");
  }
  const monitor = row.purpose === "MONITOR";
  if (monitor && occurrence.trigger === "clock" && inMaintenance(await monitorDefinition(tx, row), new Date())) {
    return recordSkipped(tx, row, occurrence, "This monitor is in a maintenance window.", "MAINTENANCE");
  }
  const queue = { state: { in: pendingStates }, expiresAt: { gt: new Date() } };
  const [workspaceJobs, globalJobs] = await Promise.all([
    tx.ciJob.count({ where: { ...queue, workspaceId: row.workspaceId } }), tx.ciJob.count({ where: queue }),
  ]);
  const [rate] = await tx.$queryRaw<{ allowed: boolean }[]>`
    SELECT studio_outbound_debit(floor(extract(epoch FROM clock_timestamp())/60)::bigint,
      ARRAY['ci:enqueue:global', ${"ci:enqueue:workspace:" + row.workspaceId}, ${monitor ? "monitor:global" : "schedule:global"},
        ${(monitor ? "monitor:workspace:" : "schedule:workspace:") + row.workspaceId}]::text[],
      ARRAY[600,60,${monitor ? 90 : 100}::int,${monitor ? 8 : 10}::int]::int[]) AS allowed
  `;
  if (workspaceJobs >= 20 || globalJobs >= 500 || !rate?.allowed) {
    if (occurrence.trigger === "manual") throw jsonResponse({ message: "The execution queue is full. Try again shortly." }, 429);
    return recordSkipped(tx, row, occurrence, "Skipped because execution capacity was unavailable.");
  }
  const input = await checkedScheduleInput(tx, row);
  const serialized = JSON.stringify(input);
  if (Buffer.byteLength(serialized) > 1024 * 1024) throw new WorkspaceInputError("The saved definition exceeds the job input limit.");
  const data = occurrenceData(row, occurrence);
  const metadata = { scheduleId: row.id, scheduleName: row.name, intendedAt: occurrence.intendedAt.toISOString(),
    trigger: occurrence.trigger, attempt: String(occurrence.attempt), targetRevision: row.targetRevision };
  await tx.ciJob.create({ data: { id: data.id, workspaceId: row.workspaceId, projectId: row.projectId, idempotencyKey: data.id,
    inputDigest: "", source: monitor ? "MONITORING" : "SCHEDULED", metadata, input: storedJson(encryptEnvironmentSecret(serialized, data.id, row.id)),
    expiresAt: new Date(Date.now() + queueExpiry) } });
  return tx.scheduleRun.create({ data: { ...data, state: "QUEUED" } });
}

export async function dispatchSchedules(scope?: string) {
  const db = workspaceDb();
  // Select at most one candidate per workspace in a tick. The workspace row serializes dispatch with edits.
  const due = await db.$queryRaw<{ id: string; workspaceId: string }[]>`
    SELECT id, "workspaceId" FROM (
      SELECT DISTINCT ON ("workspaceId") id, "workspaceId", least("nextRunAt", "retryAt") AS due
      FROM "TestSchedule" WHERE NOT paused AND ("nextRunAt" <= now() OR "retryAt" <= now())
        AND (${scope ?? null}::uuid IS NULL OR "workspaceId"=${scope ?? null}::uuid)
      ORDER BY "workspaceId", least("nextRunAt", "retryAt"), id
    ) tenants ORDER BY due, id LIMIT 8
  `;
  for (const candidate of due) await db.$transaction(async (tx) => {
    await lockWorkspace(tx, candidate.workspaceId);
    const row = await tx.testSchedule.findUnique({ where: { id: candidate.id } });
    const now = new Date();
    if (!row || row.paused) return;
    const retry = Boolean(row.retryFor && row.retryAt && row.retryAt <= now && (!row.nextRunAt || row.retryAt < row.nextRunAt));
    if (!retry && (!row.nextRunAt || row.nextRunAt > now)) return;
    const rule = row as ScheduleRules;
    const occurrence = retry ? { intendedAt: row.retryFor!, skipped: Boolean(row.endsAt && row.endsAt < now) || +now - +row.retryAt! > 300_000 }
      : dueScheduleRun(rule, row.nextRunAt!, now);
    const current = { id: randomUUID(), trigger: "clock" as const, attempt: retry ? row.retryAttempt : 0, intendedAt: occurrence.intendedAt };
    const minimum = monitorLimits().minimum;
    if (row.purpose === "MONITOR" && (row.intervalMinutes ?? 0) < minimum) {
      await tx.testSchedule.update({ where: { id: row.id }, data: { intervalMinutes: minimum, anchor: now, nextRunAt: new Date(+now + minimum * 60_000) } });
      await recordSkipped(tx, row, current, "The worker rescheduled this check to comply with the deployment’s minimum interval.");
      return;
    }
    const changes = retry ? { retryAt: null, retryFor: null, retryAttempt: 0 } : { nextRunAt: nextScheduleRun(rule, now) };
    await tx.testSchedule.update({ where: { id: row.id }, data: changes });
    if (occurrence.skipped) { await recordSkipped(tx, row, current, "Skipped a missed occurrence outside the dispatch window."); return; }
    try { await enqueueSchedule(tx, row, current); }
    catch (error) {
      if (!expected(error)) throw error;
      const problem = error instanceof Response ? await error.json().catch(() => null) : null;
      if (row.purpose === "MONITOR") {
        const outcome = problem?.code === "maintenance" ? "MAINTENANCE" : "UNKNOWN";
        await recordSkipped(tx, row, current, typeof problem?.message === "string" ? problem.message.slice(0, 250)
          : "The reviewed monitor target, environment or configuration is unavailable.", outcome);
        return;
      }
      await tx.testSchedule.update({ where: { id: row.id }, data: { paused: true, nextRunAt: null, retryAt: null, retryFor: null, retryAttempt: 0 } });
      const message = problem?.message ?? (error instanceof WorkspaceInputError ? error.message : undefined);
      await recordSkipped(tx, row, current, typeof message === "string" ? `Schedule paused. ${message}`.slice(0, 250)
        : "Schedule paused. Its reviewed target, environment or owner is unavailable.");
    }
  }, { timeout: 12_000 });
}

export async function finishScheduleRun(tx: WorkspaceTransaction, job: CiJob, state: string, info: {
  historyId?: string | null; message?: string; retrySafe?: boolean; sample?: HealthObservation;
}) {
  if (!scheduledJob(job.source)) return;
  const run = await tx.scheduleRun.findUnique({ where: { id: job.id } });
  if (!run) return;
  const finishedAt = new Date();
  const finished = await tx.scheduleRun.update({ where: { id: job.id }, data: { state, startedAt: job.startedAt, finishedAt,
    historyId: info.historyId, message: info.message?.slice(0, 250) } });
  if (job.source === "MONITORING") {
    await recordMonitorSample(tx, finished, state === "CANCELLED" ? { outcome: "CANCELLED", message: "Check cancelled." } : info.sample ??
      { outcome: "UNKNOWN", message: info.message ?? "Studio could not complete this health check." });
    return;
  }
  if (!info.retrySafe || run.trigger !== "clock" || (state !== "FAILED" && state !== "ERROR")) return;
  // An edit or pause holds the schedule row. In that case its new revision supersedes this retry.
  const [schedule] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "TestSchedule" WHERE id=${run.scheduleId}::uuid AND revision=${run.scheduleRevision}::int
      AND NOT paused AND NOT "allowWrites" AND retries>${run.attempt}::int FOR UPDATE SKIP LOCKED
  `;
  if (schedule) await tx.testSchedule.update({ where: { id: schedule.id }, data: {
    retryAt: new Date(+finishedAt + (run.attempt + 1) * 60_000), retryFor: run.intendedAt, retryAttempt: run.attempt + 1,
  } });
}

export async function reconcileScheduledRuns(scope?: string) {
  // Reconcile terminal jobs recovered by the shared lease sweeper. An interrupted run is never retried here.
  await workspaceDb().$executeRaw`
    WITH changed AS (
      UPDATE "ScheduleRun" r SET state=j.state, "startedAt"=j."startedAt", "finishedAt"=j."finishedAt",
        "historyId"=j."historyId", message=left(j.result->>'message',250),
        "healthState"=CASE WHEN r.purpose='MONITOR' THEN 'UNKNOWN' ELSE r."healthState" END,
        "healthOutcome"=CASE WHEN r.purpose='MONITOR' THEN CASE WHEN j.state='CANCELLED' THEN 'CANCELLED' ELSE 'UNKNOWN' END ELSE r."healthOutcome" END
      FROM "CiJob" j WHERE r.id=j.id AND r.state IN ('QUEUED','RUNNING') AND j.state NOT IN ('QUEUED','RUNNING')
         AND (${scope ?? null}::uuid IS NULL OR r."workspaceId"=${scope ?? null}::uuid)
      RETURNING r."scheduleId",r.purpose,(r."finishedAt" AT TIME ZONE 'UTC')::date AS day
    ), reset AS (
      UPDATE "HealthMonitor" h SET failures=0, recoveries=0, "firstFailureAt"=NULL
      FROM changed c WHERE c.purpose='MONITOR' AND h.id=c."scheduleId" RETURNING h.id
    ) INSERT INTO "HealthDaily" ("monitorId",day,unknown)
      SELECT c."scheduleId",c.day,count(*)::int FROM changed c JOIN reset h ON h.id=c."scheduleId"
      WHERE c.purpose='MONITOR' AND c.day IS NOT NULL GROUP BY c."scheduleId",c.day
    ON CONFLICT ("monitorId",day) DO UPDATE SET unknown="HealthDaily".unknown+excluded.unknown
  `;
}
