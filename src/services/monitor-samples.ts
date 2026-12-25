/** Purpose: Finalizes check evidence, aggregates and incident events in the worker’s completion transaction. */

import "server-only";
import type { ScheduleRun } from "@/generated/prisma/client";
import type { HealthObservation } from "@/features/workspace/monitor-data";
import { workspaceDb } from "@/lib/db";
import { healthTransition, observed } from "./monitor-health";
import type { WorkspaceTransaction } from "./workspace-access";

export async function recordMonitorSample(tx: WorkspaceTransaction, run: ScheduleRun, sample: HealthObservation) {
  const now = run.finishedAt ?? new Date();
  // Serialize incident transitions even if a skipped and a completed check are recorded concurrently.
  const [lock] = await tx.$queryRaw<{ id: string }[]>`
    SELECT h.id FROM "HealthMonitor" h WHERE h.id=${run.scheduleId}::uuid AND h."workspaceId"=${run.workspaceId}::uuid FOR UPDATE
  `;
  if (!lock) return;
  const [row, schedule, open] = await Promise.all([
    tx.healthMonitor.findUniqueOrThrow({ where: { id: run.scheduleId } }),
    tx.testSchedule.findUnique({ where: { id: run.scheduleId }, select: { revision: true, paused: true } }),
    tx.healthIncident.findFirst({ where: { monitorId: run.scheduleId, resolvedAt: null }, select: { id: true } }),
  ]);
  const current = !row.archivedAt && schedule?.revision === run.scheduleRevision && !schedule.paused;
  const transition = healthTransition(row, sample.outcome, now, Boolean(open));
  const state = current && observed(sample.outcome) ? ("state" in transition.next ? transition.next.state : row.state) : "UNKNOWN";
  await tx.scheduleRun.update({ where: { id: run.id }, data: { healthOutcome: sample.outcome,
    healthState: sample.outcome === "MAINTENANCE" ? "MAINTENANCE" : state, message: sample.message.slice(0, 250),
    httpStatus: sample.httpStatus, responseMs: sample.responseMs, certificateExpiresAt: sample.certificateExpiresAt } });
  if (current) {
    await tx.healthMonitor.update({ where: { id: row.id }, data: { ...transition.next,
      ...(observed(sample.outcome) && { certificateExpiresAt: sample.certificateExpiresAt ?? row.certificateExpiresAt }) } });
    if (transition.event === "OPENED") {
      const incident = await tx.healthIncident.create({ data: { monitorId: row.id, openedAt: now,
        firstFailureAt: row.firstFailureAt ?? now, reason: sample.message.slice(0, 250), openingCheckId: run.id } });
      await tx.healthEvent.create({ data: { incidentId: incident.id, kind: "OPENED" } });
    } else if (transition.event === "RECOVERED" && open) {
      await tx.healthIncident.update({ where: { id: open.id }, data: { resolvedAt: now, resolution: "RECOVERED", closingCheckId: run.id } });
      await tx.healthEvent.create({ data: { incidentId: open.id, kind: "RECOVERED" } });
    }
  }
  const ok = sample.outcome === "PASS" || sample.outcome === "SLOW", fail = sample.outcome === "FAIL";
  const response = sample.responseMs ?? null;
  await tx.$executeRaw`
    INSERT INTO "HealthDaily" ("monitorId",day,successes,failures,unknown,maintenance,samples,"totalMs","minMs","maxMs")
    VALUES (${row.id}::uuid, ${now.toISOString().slice(0, 10)}::date, ${Number(ok)}::int, ${Number(fail)}::int,
      ${Number(sample.outcome === "UNKNOWN" || sample.outcome === "CANCELLED")}::int, ${Number(sample.outcome === "MAINTENANCE")}::int,
      ${Number(response !== null)}::int, ${response ?? 0}::float8, ${response}::float8, ${response}::float8)
    ON CONFLICT ("monitorId",day) DO UPDATE SET successes="HealthDaily".successes+excluded.successes,
      failures="HealthDaily".failures+excluded.failures, unknown="HealthDaily".unknown+excluded.unknown,
      maintenance="HealthDaily".maintenance+excluded.maintenance, samples="HealthDaily".samples+excluded.samples,
      "totalMs"="HealthDaily"."totalMs"+excluded."totalMs", "minMs"=least("HealthDaily"."minMs", excluded."minMs"),
      "maxMs"=greatest("HealthDaily"."maxMs", excluded."maxMs")
  `;
}

export async function retainMonitorRecords(scope?: string) {
  const db = workspaceDb();
  await db.$transaction(async (tx) => {
    // Only monitor-created evidence is subject to monitor retention. Ordinary History and legacy runs are independent.
    await tx.$executeRaw`
      DELETE FROM "TestRun" WHERE id IN (SELECT r.id FROM "TestRun" r JOIN "Project" p ON p.id=r."projectId"
        WHERE r.source='MONITORING' AND r."startedAt" < (now() AT TIME ZONE 'UTC') - interval '31 days'
        AND (${scope ?? null}::uuid IS NULL OR p."workspaceId"=${scope ?? null}::uuid) LIMIT 500)
    `;
    await tx.$executeRaw`
      DELETE FROM "ScheduleRun" WHERE id IN (SELECT id FROM "ScheduleRun" WHERE purpose='MONITOR'
        AND "finishedAt" < now()-interval '31 days' AND (${scope ?? null}::uuid IS NULL OR "workspaceId"=${scope ?? null}::uuid) LIMIT 500)
    `;
    await tx.$executeRaw`
      DELETE FROM "HealthDaily" d USING "HealthMonitor" h WHERE h.id=d."monitorId" AND day < current_date-366
        AND (${scope ?? null}::uuid IS NULL OR h."workspaceId"=${scope ?? null}::uuid)
    `;
    await tx.$executeRaw`
      DELETE FROM "HealthIncident" i USING "HealthMonitor" h WHERE h.id=i."monitorId" AND "resolvedAt" < now()-interval '366 days'
        AND (${scope ?? null}::uuid IS NULL OR h."workspaceId"=${scope ?? null}::uuid)
    `;
    const archiveCutoff = new Date(Date.now() - 366 * 86_400_000);
    const archived = await tx.healthMonitor.findMany({ where: { workspaceId: scope, archivedAt: { lt: archiveCutoff } }, select: { id: true }, take: 250 });
    if (archived.length) {
      const id = { in: archived.map((row) => row.id) };
      await tx.testSchedule.deleteMany({ where: { id, purpose: "MONITOR", paused: true } });
      await tx.healthMonitor.deleteMany({ where: { id, workspaceId: scope, archivedAt: { lt: archiveCutoff } } });
    }
  });
}
