/** Purpose: Authorizes monitor configuration and reads scoped health, check and incident history. */

import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Prisma, type HealthMonitor, type TestSchedule } from "@/generated/prisma/client";
import type { HttpRequest } from "@/engine/types/request.types";
import { healthLabels, monitorRanges, type HealthOutcome, type MonitorRange } from "@/features/workspace/monitor-data";
import { idOf, nameOf, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { reusableRequest } from "./automation-definitions";
import { storedJson } from "./automation.service";
import { ciReady } from "./ci-jobs";
import { availability, inMaintenance, monitorState } from "./monitor-health";
import { monitorEndpoint, monitorExpectations, monitorLimits, monitorReadOnly } from "./monitor-target";
import { enqueueSchedule } from "./schedule-queue";
import { scheduleEnvironment, scheduleTarget } from "./schedule-target";
import { stopOccurrences } from "./schedules";
import { inWorkspace, workspaceNotFound, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

type Scope = { workspaceId: string; projectId: string; actorId: string };
const where = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });
const method = (target: HttpRequest) => target.method + " " + monitorEndpoint(target);
const schedulePage = 20;
const historyPage = 25;
const integer = (value: unknown, min: number, max: number, field: string) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new WorkspaceInputError(`${field} must be a whole number from ${min} to ${max}.`);
  return value;
};

function date(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length !== 24) throw new WorkspaceInputError("Use valid maintenance dates.");
  const result = new Date(value);
  if (!Number.isFinite(+result) || result.toISOString() !== value) throw new WorkspaceInputError("Use valid maintenance dates.");
  return result;
}

async function requireProject(tx: WorkspaceTransaction, scope: Scope) {
  if (!await tx.project.findUnique({ where: { id: scope.projectId, workspaceId: scope.workspaceId }, select: { id: true } })) throw workspaceNotFound();
}

function pageOf(value: string | null) {
  const page = Number(value || 1);
  return Number.isInteger(page) ? Math.max(1, Math.min(page, 1000)) : 1;
}

async function listMonitors(tx: WorkspaceTransaction, scope: Scope, query: URLSearchParams) {
  const page = pageOf(query.get("page")), status = query.get("status") || "";
  if (status && status !== "ARCHIVED" && !Object.hasOwn(healthLabels, status)) throw new WorkspaceInputError("Choose a supported health status.");
  const q = (query.get("q") ?? "").trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
  const rows = await tx.$queryRaw<{ items: unknown[]; count: number; operational: number; degraded: number; down: number; other: number }[]>`
    WITH entries AS MATERIALIZED (
      SELECT s.id, s.name, s.revision, s."allowWrites", s.paused, s."nextRunAt", s."intervalMinutes", h.endpoint, h.failures,
        h."maintenanceFrom", h."maintenanceTo", h."certificateExpiresAt", h."archivedAt" IS NOT NULL AS archived,
        latest.evidence AS last,
        CASE WHEN s.paused THEN 'PAUSED' WHEN h."maintenanceFrom" <= now() AND h."maintenanceTo" > now() THEN 'MAINTENANCE'
          WHEN latest.outcome IS NULL OR latest.outcome NOT IN ('PASS','SLOW','FAIL') OR h."lastObservedAt" IS NULL
            OR h."lastObservedAt" < now()-make_interval(mins=>greatest(10,s."intervalMinutes"*2)) THEN 'UNKNOWN'
          ELSE h.state END AS state
      FROM "HealthMonitor" h JOIN "TestSchedule" s ON s.id=h.id AND s.purpose='MONITOR'
      LEFT JOIN LATERAL (
        SELECT to_jsonb(r) AS evidence,r."healthOutcome" AS outcome FROM "ScheduleRun" r
        WHERE r."workspaceId"=h."workspaceId" AND r."scheduleId"=h.id AND r.purpose='MONITOR' AND r."finishedAt" IS NOT NULL
        ORDER BY r."intendedAt" DESC,r.id DESC LIMIT 1
      ) latest ON true
      WHERE h."workspaceId"=${scope.workspaceId}::uuid AND h."projectId"=${scope.projectId}::uuid
        AND (${status}='ARCHIVED' AND h."archivedAt" IS NOT NULL OR ${status}<>'ARCHIVED' AND h."archivedAt" IS NULL)
    ), shown AS (
      SELECT * FROM entries WHERE (${q}='' OR name ILIKE '%'||${q}||'%' OR endpoint ILIKE '%'||${q}||'%')
        AND (${status} IN ('','ARCHIVED') OR state=${status})
    ), page AS (SELECT * FROM shown ORDER BY name,id OFFSET ${(page - 1) * schedulePage}::int LIMIT ${schedulePage}::int),
    cards AS (
      SELECT p.*,summary.uptime,coalesce(recent.timeline,'[]'::jsonb) AS timeline FROM page p
      CROSS JOIN LATERAL (
        SELECT 100.0*count(*) FILTER (WHERE r."healthOutcome" IN ('PASS','SLOW')) /
          nullif(count(*) FILTER (WHERE r."healthOutcome" IN ('PASS','SLOW','FAIL')),0) AS uptime
        FROM "ScheduleRun" r WHERE r."scheduleId"=p.id AND r."workspaceId"=${scope.workspaceId}::uuid
          AND r."intendedAt">=now()-interval '24 hours' AND r."finishedAt">=now()-interval '24 hours'
      ) summary
      CROSS JOIN LATERAL (
        SELECT jsonb_agg(to_jsonb(checks) ORDER BY at) AS timeline FROM (
          SELECT r."finishedAt" AS at, r."healthOutcome" AS outcome FROM "ScheduleRun" r
          WHERE r."scheduleId"=p.id AND r."workspaceId"=${scope.workspaceId}::uuid AND r."healthOutcome" IS NOT NULL
          ORDER BY r."intendedAt" DESC,r.id DESC LIMIT 16
        ) checks
      ) recent
    )
    SELECT coalesce((SELECT jsonb_agg(to_jsonb(cards) ORDER BY name,id) FROM cards),'[]'::jsonb) AS items,
      (SELECT count(*)::int FROM shown) AS count, count(*) FILTER (WHERE state='OPERATIONAL')::int AS operational,
      count(*) FILTER (WHERE state='DEGRADED')::int AS degraded, count(*) FILTER (WHERE state='DOWN')::int AS down,
      count(*) FILTER (WHERE state NOT IN ('OPERATIONAL','DEGRADED','DOWN'))::int AS other FROM entries
  `;
  return { ...rows[0], page, pageSize: schedulePage };
}

async function detail(tx: WorkspaceTransaction, scope: Scope, id: string, range: MonitorRange, checksPage: number, incidentsPage: number) {
  const filter = where(scope);
  const [row, schedule] = await Promise.all([
    tx.healthMonitor.findFirst({ where: { id, ...filter } }), tx.testSchedule.findFirst({ where: { id, ...filter, purpose: "MONITOR" } }),
  ]);
  if (!row || !schedule) throw workspaceNotFound();
  const now = new Date(), since = new Date(+now - range * 3_600_000);
  const runWhere = { ...filter, scheduleId: id, purpose: "MONITOR" };
  const [last, checks, incidents, daily, metrics, trend] = await Promise.all([
    tx.scheduleRun.findFirst({ where: { ...runWhere, finishedAt: { not: null } }, orderBy: [{ intendedAt: "desc" }, { id: "desc" }] }),
    tx.scheduleRun.findMany({ where: { ...runWhere, OR: [{ finishedAt: { gte: since } }, { finishedAt: null }] },
      orderBy: [{ intendedAt: "desc" }, { id: "desc" }], skip: (checksPage - 1) * historyPage, take: historyPage + 1 }),
    tx.healthIncident.findMany({ where: { monitorId: id, OR: [{ resolvedAt: { gte: since } }, { resolvedAt: null }] },
      orderBy: [{ openedAt: "desc" }, { id: "desc" }], skip: (incidentsPage - 1) * historyPage, take: historyPage + 1 }),
    tx.healthDaily.aggregate({ where: { monitorId: id, day: { gte: new Date(+now - 366 * 86_400_000) } },
      _sum: { successes: true, failures: true, unknown: true, maintenance: true, samples: true, totalMs: true },
      _min: { day: true, minMs: true }, _max: { maxMs: true } }),
    tx.$queryRaw<{ successes: number; failures: number; unknown: number; maintenance: number; average: number | null; min: number | null;
      max: number | null; p50: number | null; p95: number | null; p99: number | null; downtimeMs: number; activeIncidents: number; resolvedIncidents: number }[]>`
      WITH samples AS (
        SELECT "healthOutcome" outcome,"healthState" state,"responseMs" ms,"finishedAt" at,
          lead("finishedAt") OVER (ORDER BY "finishedAt",id) AS next,
          lead("healthOutcome") OVER (ORDER BY "finishedAt",id) AS "nextOutcome"
        FROM "ScheduleRun" WHERE "workspaceId"=${scope.workspaceId}::uuid AND "scheduleId"=${id}::uuid
          AND purpose='MONITOR' AND "intendedAt">=${since} AND "finishedAt">=${since} AND "finishedAt"<=${now}
      ) SELECT count(*) FILTER(WHERE outcome IN ('PASS','SLOW'))::int AS successes, count(*) FILTER(WHERE outcome='FAIL')::int AS failures,
        count(*) FILTER(WHERE outcome IN ('UNKNOWN','CANCELLED'))::int AS unknown, count(*) FILTER(WHERE outcome='MAINTENANCE')::int AS maintenance,
        avg(ms) AS average,min(ms) AS min,max(ms) AS max, percentile_cont(0.50) WITHIN GROUP (ORDER BY ms) AS p50,
        CASE WHEN count(ms)>=20 THEN percentile_cont(0.95) WITHIN GROUP (ORDER BY ms) END AS p95,
        CASE WHEN count(ms)>=100 THEN percentile_cont(0.99) WITHIN GROUP (ORDER BY ms) END AS p99,
        coalesce(sum(extract(epoch FROM (least(coalesce(next,${now}), at+make_interval(mins=>${schedule.intervalMinutes ?? 5}::int), ${now})-at)))
          FILTER (WHERE outcome='FAIL' AND state='DOWN' AND "nextOutcome"='FAIL'),0)::float8*1000 AS "downtimeMs",
        (SELECT count(*)::int FROM "HealthIncident" WHERE "monitorId"=${id}::uuid AND "resolvedAt" IS NULL) AS "activeIncidents",
        (SELECT count(*)::int FROM "HealthIncident" WHERE "monitorId"=${id}::uuid AND "resolvedAt">=${since}) AS "resolvedIncidents" FROM samples
    `,
    tx.$queryRaw<{ time: Date; ms: number | null; outcome: HealthOutcome }[]>`
      SELECT date_bin(make_interval(mins=>${range * 60 / 48}::int),r."finishedAt",${since}) AS time, avg(r."responseMs") AS ms,
        CASE WHEN bool_or(r."healthOutcome"='FAIL') THEN 'FAIL' WHEN bool_or(r."healthOutcome"='SLOW') THEN 'SLOW'
          WHEN bool_or(r."healthOutcome"='PASS') THEN 'PASS' WHEN bool_or(r."healthOutcome"='MAINTENANCE') THEN 'MAINTENANCE' ELSE 'UNKNOWN' END AS outcome
      FROM "ScheduleRun" r WHERE r."workspaceId"=${scope.workspaceId}::uuid AND r."scheduleId"=${id}::uuid AND r."intendedAt">=${since}
        AND r."finishedAt">=${since} AND r."finishedAt"<=${now} AND r.purpose='MONITOR' GROUP BY time ORDER BY time
    `,
  ]);
  const series = new Map(trend.map((point) => [+point.time, point]));
  const buckets = Array.from({ length: 48 }, (_, index) => {
    const time = new Date(+since + index * range * 3_600_000 / 48);
    return series.get(+time) ?? { time, ms: null, outcome: "UNKNOWN" as const };
  });
  return { monitor: { id, name: schedule.name, revision: schedule.revision, paused: schedule.paused, allowWrites: schedule.allowWrites,
    nextRunAt: schedule.nextRunAt, intervalMinutes: schedule.intervalMinutes, endpoint: row.endpoint, failures: row.failures,
    maintenanceFrom: row.maintenanceFrom, maintenanceTo: row.maintenanceTo, certificateExpiresAt: row.certificateExpiresAt,
    archived: Boolean(row.archivedAt), state: monitorState(row, schedule, last?.healthOutcome, now), last,
    uptime: availability(metrics[0].successes, metrics[0].failures), timeline: trend.length ? buckets.map(({ time, outcome }) => ({ at: time, outcome })) : [] },
  configuration: { requestId: row.standalone ? null : schedule.targetId, standalone: row.standalone, environmentId: schedule.environmentId,
    environmentName: schedule.environmentName, checks: row.checks, timeoutMs: row.timeoutMs, latencyMs: row.latencyMs,
    failureLimit: row.failureLimit, recoveryLimit: row.recoveryLimit }, metrics: metrics[0], trend: buckets, checks: checks.slice(0, historyPage),
  incidents: incidents.slice(0, historyPage).map((incident) => ({ ...incident, durationMs: +(incident.resolvedAt ?? now) - +incident.openedAt })),
  retained: daily._min.day && { since: daily._min.day, successes: daily._sum.successes, failures: daily._sum.failures,
    unknown: daily._sum.unknown, maintenance: daily._sum.maintenance,
    uptime: availability(daily._sum.successes ?? 0, daily._sum.failures ?? 0),
    average: daily._sum.samples ? (daily._sum.totalMs ?? 0) / daily._sum.samples : null, min: daily._min.minMs, max: daily._max.maxMs },
  hasMore: checks.length > historyPage, hasMoreIncidents: incidents.length > historyPage };
}

export async function readMonitors(scope: Scope, query: URLSearchParams) {
  const result = await inWorkspace(scope.workspaceId, scope.actorId, "view", async (tx, access) => {
    await requireProject(tx, scope);
    if (query.has("catalog")) {
      const options = { select: { id: true, name: true }, orderBy: { name: "asc" as const }, take: 200 };
      const [requests, environments] = await Promise.all([
        tx.savedRequest.findMany({ ...options, where: { projectId: scope.projectId, method: { not: null } } }),
        tx.environment.findMany({ ...options, where: { projectId: scope.projectId } }),
      ]);
      return { requests, environments, owner: access.role === "OWNER", minimum: monitorLimits().minimum };
    }
    if (query.has("id")) {
      const range = monitorRanges.find((value) => value === Number(query.get("hours"))) ?? 24;
      return detail(tx, scope, idOf(query.get("id")), range, pageOf(query.get("page")), pageOf(query.get("incidents")));
    }
    return listMonitors(tx, scope, query);
  }, false);
  if (query.has("catalog") || query.has("id")) return result;
  return { ...result, workerReady: await ciReady(scope.workspaceId) };
}

async function reviewed(tx: WorkspaceTransaction, access: WorkspaceAccess, scope: Scope, id: string, data: Record<string, unknown>) {
  const name = nameOf(data.name), requestId = optionalId(data.requestId), environmentId = optionalId(data.environmentId);
  const now = new Date(), limits = monitorLimits();
  const intervalMinutes = integer(data.intervalMinutes, limits.minimum, 43_200, "Interval in minutes");
  const timeoutMs = integer(data.timeoutMs, 250, 60_000, "Timeout in milliseconds");
  const latencyMs = data.latencyMs == null ? null : integer(data.latencyMs, 1, timeoutMs, "Latency threshold in milliseconds");
  const failureLimit = integer(data.failureLimit, 1, 10, "Failure threshold");
  const recoveryLimit = integer(data.recoveryLimit, 1, 10, "Recovery threshold");
  const maintenanceFrom = date(data.maintenanceFrom), maintenanceTo = date(data.maintenanceTo);
  if (Boolean(maintenanceFrom) !== Boolean(maintenanceTo) || maintenanceFrom && maintenanceTo &&
      (+maintenanceTo <= +maintenanceFrom || +maintenanceTo - +maintenanceFrom > 30 * 86_400_000)) {
    throw new WorkspaceInputError("Provide a maintenance start and end with a duration up to 30 days.");
  }
  const saved = requestId ? await scheduleTarget(tx, scope.workspaceId, scope.projectId, "requests", requestId) : undefined;
  const request = saved ? saved.input.definition as HttpRequest : reusableRequest(data.standalone);
  if (request.payload?.kind === "multipart" || request.payload?.kind === "binary") throw new WorkspaceInputError("Monitor a request that runs without local file uploads.");
  const checks = monitorExpectations(data, request), allowWrites = !monitorReadOnly(request);
  if (allowWrites && (access.role !== "OWNER" || data.allowWrites !== true)) {
    throw jsonResponse({ message: "A workspace Owner must explicitly authorize recurring checks that can modify target data." }, 403);
  }
  const environment = await scheduleEnvironment(tx, scope.projectId, environmentId);
  return { schedule: { purpose: "MONITOR", name, targetKind: "requests", targetId: requestId ?? id, targetName: saved?.input.name ?? name,
    targetRevision: saved?.revision ?? now.toISOString(), environmentId, environmentName: environment?.name ?? null, environmentRevision: environment?.revision ?? null,
    cadence: "interval", intervalMinutes, timezone: "UTC", missedPolicy: "skip", anchor: now, nextRunAt: new Date(+now + intervalMinutes * 60_000), allowWrites },
  health: { endpoint: method(request), standalone: requestId ? Prisma.DbNull : storedJson(request, 64 * 1024), checks: storedJson(checks, 64 * 1024),
    timeoutMs, latencyMs, failureLimit, recoveryLimit, maintenanceFrom, maintenanceTo } };
}

async function closeIncident(tx: WorkspaceTransaction, id: string, resolution: string) {
  const [open] = await tx.healthIncident.updateManyAndReturn({ where: { monitorId: id, resolvedAt: null }, data: { resolvedAt: new Date(), resolution }, select: { id: true } });
  if (open) await tx.healthEvent.create({ data: { incidentId: open.id, kind: "CLOSED" } });
}

function checksChanged(row: HealthMonitor, schedule: TestSchedule, values: Awaited<ReturnType<typeof reviewed>>) {
  return schedule.environmentRevision !== values.schedule.environmentRevision || schedule.environmentId !== values.schedule.environmentId ||
    schedule.targetId !== values.schedule.targetId || !row.standalone && schedule.targetRevision !== values.schedule.targetRevision ||
    row.timeoutMs !== values.health.timeoutMs || row.latencyMs !== values.health.latencyMs || row.failureLimit !== values.health.failureLimit ||
    row.recoveryLimit !== values.health.recoveryLimit || !isDeepStrictEqual(row.checks, values.health.checks) ||
    Boolean(row.standalone) && !isDeepStrictEqual(row.standalone, values.health.standalone);
}

export function writeMonitor(scope: Scope, data: Record<string, unknown>) {
  return inWorkspace(scope.workspaceId, scope.actorId, "edit", async (tx, access) => {
    await requireProject(tx, scope);
    const project = where(scope);
    async function ensureCapacity() {
      if (await tx.healthMonitor.count({ where: { workspaceId: scope.workspaceId, archivedAt: null } }) >= monitorLimits().workspace) {
        throw jsonResponse({ message: "This workspace has reached its active monitor limit." }, 429);
      }
    }
    if (data.action === "create") {
      await ensureCapacity();
      const id = randomUUID(), values = await reviewed(tx, access, scope, id, data);
      await tx.testSchedule.create({ data: { ...scope, id, ...values.schedule } });
      await tx.healthMonitor.create({ data: { ...project, id, ...values.health } });
      return { id };
    }
    const id = idOf(data.id);
    const [row, schedule] = await Promise.all([
      tx.healthMonitor.findFirst({ where: { ...project, id, archivedAt: null } }),
      tx.testSchedule.findFirst({ where: { ...project, id, purpose: "MONITOR" } }),
    ]);
    if (!row || !schedule) throw workspaceNotFound();
    if (schedule.revision !== data.revision) throw jsonResponse({ message: "The monitor changed. Refresh and try again." }, 409);
    if (schedule.allowWrites && access.role !== "OWNER" && !["pause", "cancel"].includes(String(data.action))) {
      throw jsonResponse({ message: "Only an Owner can manage this write-capable monitor." }, 403);
    }
    const revision = { increment: 1 };
    if (data.action === "check") {
      if (inMaintenance(row, new Date())) throw jsonResponse({ message: "This monitor is in a maintenance window." }, 409);
      if (schedule.allowWrites && data.confirm !== true) throw new WorkspaceInputError("Confirm this check can modify target data.");
      if (!await ciReady(scope.workspaceId)) throw jsonResponse({ message: "No execution worker is ready for this workspace." }, 503);
      return { id, run: await enqueueSchedule(tx, schedule, { id: idOf(data.operation), intendedAt: new Date(), trigger: "manual", attempt: 0 }) };
    }
    if (data.action === "cancel") { await stopOccurrences(tx, schedule, idOf(data.runId)); return { id }; }
    if (data.action === "rename") {
      await tx.testSchedule.update({ where: { id }, data: { name: nameOf(data.name) } });
      return { id };
    }
    if (data.action === "pause" || data.action === "delete") {
      await stopOccurrences(tx, schedule);
      await tx.testSchedule.update({ where: { id }, data: { paused: true, nextRunAt: null, revision } });
      await tx.healthMonitor.update({ where: { id }, data: { failures: 0, recoveries: 0, firstFailureAt: null,
        ...(data.action === "delete" && { archivedAt: new Date() }) } });
      if (data.action === "delete") await closeIncident(tx, id, "ARCHIVED");
      return { id, deleted: data.action === "delete" };
    }
    if (data.action === "resume") {
      if (schedule.allowWrites && data.confirm !== true) throw new WorkspaceInputError("Confirm recurring checks can modify target data.");
      const now = new Date();
      const intervalMinutes = Math.max(schedule.intervalMinutes ?? 5, monitorLimits().minimum);
      await tx.testSchedule.update({ where: { id }, data: { paused: false, anchor: now, intervalMinutes,
        nextRunAt: new Date(+now + intervalMinutes * 60_000), revision } });
      await tx.healthMonitor.update({ where: { id }, data: { state: "UNKNOWN", lastObservedAt: null } });
      return { id };
    }
    if (data.action === "duplicate") {
      await ensureCapacity();
      const copy = randomUUID();
      const { targetKind, targetId, targetName, targetRevision, environmentId, environmentName, environmentRevision,
        cadence, intervalMinutes, timezone, missedPolicy, anchor, allowWrites } = schedule;
      const { endpoint, standalone, checks, timeoutMs, latencyMs, failureLimit, recoveryLimit, maintenanceFrom, maintenanceTo } = row;
      await tx.testSchedule.create({ data: { ...scope, id: copy, purpose: "MONITOR", name: `${schedule.name.slice(0, 90)} copy`, targetKind,
        targetId: row.standalone ? copy : targetId, targetName, targetRevision, environmentId, environmentName, environmentRevision,
        cadence, intervalMinutes, timezone, missedPolicy, anchor, allowWrites, paused: true } });
      await tx.healthMonitor.create({ data: { ...project, id: copy, endpoint, standalone: standalone ? storedJson(standalone) : Prisma.DbNull,
        checks: storedJson(checks), timeoutMs, latencyMs, failureLimit, recoveryLimit, maintenanceFrom, maintenanceTo } });
      return { id: copy };
    }
    if (data.action === "edit") {
      const values = await reviewed(tx, access, scope, id, data);
      const reset = checksChanged(row, schedule, values);
      await stopOccurrences(tx, schedule);
      await tx.testSchedule.update({ where: { id }, data: { ...values.schedule, actorId: access.userId, revision,
        nextRunAt: schedule.paused ? null : values.schedule.nextRunAt } });
      await tx.healthMonitor.update({ where: { id }, data: { ...values.health, ...(reset && {
        state: "UNKNOWN", failures: 0, recoveries: 0, lastObservedAt: null, firstFailureAt: null, certificateExpiresAt: null,
      }) } });
      if (reset) await closeIncident(tx, id, "RECONFIGURED");
      return { id };
    }
    throw new WorkspaceInputError("Choose a supported monitor action.");
  });
}
