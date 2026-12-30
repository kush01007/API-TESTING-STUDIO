/** Purpose: Enforces scoped schedule management and exposes retained execution statistics. */

import "server-only";
import { Prisma, type ScheduleRun, type TestSchedule } from "@/generated/prisma/client";
import { scheduleKinds, type ScheduleRules } from "@/features/workspace/schedule-data";
import { idOf, nameOf, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { ciReady, discoverCi } from "./ci-jobs";
import { nextScheduleRun, scheduleRules, upcomingScheduleRuns } from "./schedule-clock";
import { enqueueSchedule } from "./schedule-queue";
import { recordMonitorSample } from "./monitor-samples";
import { scheduleEnvironment, scheduleTarget } from "./schedule-target";
import { inWorkspace, workspaceNotFound, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import { authorizedDevice } from "./local-agents";

type Scope = { workspaceId: string; projectId: string; actorId: string };
const projectWhere = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });
const pageSize = 20;
const end = () => ({ nextRunAt: null, retryAt: null, retryFor: null, retryAttempt: 0 });
async function requireProject(tx: WorkspaceTransaction, scope: Scope) {
  if (!await tx.project.findFirst({ where: { id: scope.projectId, workspaceId: scope.workspaceId }, select: { id: true } })) throw workspaceNotFound();
}

export async function readSchedules(scope: Scope, query: URLSearchParams) {
  const answer = await inWorkspace(scope.workspaceId, scope.actorId, "view", async (tx, access) => {
    await requireProject(tx, scope);
    const project = { ...projectWhere(scope), purpose: "TESTING" };
    if (query.has("catalog")) {
      const catalog = await discoverCi(project, tx);
      const requests = await tx.savedRequest.findMany({ where: { projectId: scope.projectId, method: { not: null } },
        select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 200 });
      const devices = await tx.localDevice.findMany({ where: { userId: scope.actorId, expiresAt: { gt: new Date() },
        permissions: { path: ["headless"], equals: true } }, select: { id: true, name: true, permissions: true } });
      const agents = devices.filter(({ permissions }) => {
        const policy = permissions as { workspace: string; project: string };
        return policy.workspace === scope.workspaceId && policy.project === scope.projectId;
      }).map(({ id, name }) => ({ id, name }));
      return { ...catalog, requests, agents, owner: access.role === "OWNER" };
    }
    if (query.has("id")) {
      const id = idOf(query.get("id"));
      const schedule = await tx.testSchedule.findFirst({ where: { ...project, id } });
      if (!schedule) throw workspaceNotFound();
      const runs = await tx.scheduleRun.findMany({ where: { ...project, scheduleId: id }, orderBy: [{ intendedAt: "desc" }, { attempt: "desc" }], take: 50 });
      const terminal = runs.filter(({ state }) => ["PASSED", "FAILED", "ERROR"].includes(state));
      const untilPass = terminal.findIndex(({ state }) => state === "PASSED");
      const [trend] = await tx.$queryRaw<{ passed: number; completed: number; streak: number }[]>`
        WITH events AS (
          SELECT state, row_number() OVER (ORDER BY "intendedAt" DESC, attempt DESC) AS i FROM "ScheduleRun"
          WHERE "scheduleId"=${id}::uuid AND "workspaceId"=${scope.workspaceId}::uuid AND state IN ('PASSED','FAILED','ERROR')
        ) SELECT count(*) FILTER (WHERE state='PASSED')::int AS passed, count(*)::int AS completed,
          coalesce(min(i) FILTER (WHERE state='PASSED')-1, count(*))::int AS streak FROM events
      `;
      return { schedule, runs, upcoming: schedule.paused ? [] : upcomingScheduleRuns(schedule as ScheduleRules, new Date()),
        passRate: trend.completed ? 100 * trend.passed / trend.completed : null,
        consecutiveFailures: trend.streak ?? (untilPass < 0 ? terminal.length : untilPass) };
    }
    const q = (query.get("q") ?? "").trim().slice(0, 100), filter = query.get("status");
    const kind = scheduleKinds.find((value) => value === query.get("kind"));
    const rawPage = Number(query.get("page") ?? 1), page = Number.isInteger(rawPage) ? Math.min(100, Math.max(1, rawPage)) : 1;
    const where = { ...project, ...(filter === "active" ? { paused: false, nextRunAt: { not: null } } :
      filter === "paused" ? { paused: true } : filter === "ended" ? { paused: false, nextRunAt: null } : {}), ...(kind && { targetKind: kind }),
      ...(q && { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { targetName: { contains: q, mode: "insensitive" as const } }] }) };
    const [rows, count, active, paused, running, failed] = await Promise.all([
      tx.testSchedule.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * pageSize, take: pageSize }),
      tx.testSchedule.count({ where }), tx.testSchedule.count({ where: { ...project, paused: false, nextRunAt: { not: null } } }),
      tx.testSchedule.count({ where: { ...project, paused: true } }), tx.scheduleRun.count({ where: { ...project, state: { in: ["QUEUED", "RUNNING"] } } }),
      tx.scheduleRun.count({ where: { ...project, state: { in: ["FAILED", "ERROR"] }, finishedAt: { gte: new Date(Date.now() - 86_400_000) } } }),
    ]);
    const latest = rows.length ? await tx.$queryRaw<ScheduleRun[]>`
      SELECT DISTINCT ON ("scheduleId") * FROM "ScheduleRun"
      WHERE "scheduleId" IN (${Prisma.join(rows.map(({ id }) => Prisma.sql`${id}::uuid`))}) AND "workspaceId"=${scope.workspaceId}::uuid
      ORDER BY "scheduleId", "intendedAt" DESC, attempt DESC
    ` : [];
    const map = new Map(latest.map((row) => [row.scheduleId, row]));
    return { items: rows.map((row) => ({ ...row, last: map.get(row.id) ?? null })), page, count, pageSize, metrics: { active, paused, running, failed } };
  });
  if (query.has("id") || query.has("catalog")) return answer;
  return { ...answer, workerReady: await ciReady(scope.workspaceId) };
}

export async function stopOccurrences(tx: WorkspaceTransaction, row: TestSchedule, runId?: string) {
  const matches = await tx.scheduleRun.findMany({ where: { ...(runId && { id: runId }), scheduleId: row.id,
    workspaceId: row.workspaceId, projectId: row.projectId, state: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
  const ids = matches.map(({ id }) => id);
  if (!ids.length) return;
  const now = new Date();
  const queued = await tx.ciJob.updateManyAndReturn({ where: { id: { in: ids }, state: "QUEUED" }, data: {
    state: "CANCELLED", cancelRequested: true, finishedAt: now, input: {}, result: { message: "Cancelled before execution." },
  }, select: { id: true } });
  await tx.ciJob.updateMany({ where: { id: { in: ids }, state: "RUNNING" }, data: { cancelRequested: true } });
  const cancelled = await tx.scheduleRun.updateManyAndReturn({ where: { id: { in: queued.map(({ id }) => id) } }, data: { state: "CANCELLED", finishedAt: now, message: "Cancelled before execution." } });
  if (row.purpose === "MONITOR" && cancelled[0]) await recordMonitorSample(tx, cancelled[0], { outcome: "CANCELLED", message: "Cancelled before execution." });
}

async function reviewedValues(tx: WorkspaceTransaction, access: WorkspaceAccess, scope: Scope, data: Record<string, unknown>) {
  const now = new Date(), rule = scheduleRules(data, now);
  if (rule.endsAt && rule.endsAt <= now) throw new WorkspaceInputError("Choose an end date in the future.");
  const targetKind = scheduleKinds.find((kind) => kind === data.targetKind), targetId = idOf(data.targetId);
  if (!targetKind) throw new WorkspaceInputError("Choose a saved execution target.");
  const name = nameOf(data.name), environmentId = optionalId(data.environmentId), retries = data.retries ?? 0;
  if (typeof retries !== "number" || !Number.isInteger(retries) || retries < 0 || retries > 2) throw new WorkspaceInputError("Choose zero, one or two retries.");
  const target = await scheduleTarget(tx, scope.workspaceId, scope.projectId, targetKind, targetId);
  const environment = await scheduleEnvironment(tx, scope.projectId, environmentId);
  if (!target.readOnly && (access.role !== "OWNER" || data.allowWrites !== true)) {
    throw jsonResponse({ message: "A workspace Owner must explicitly authorize recurring requests that may modify target data." }, 403);
  }
  if (retries && !target.readOnly) throw new WorkspaceInputError("Retries are available only for read-only targets.");
  const localDeviceId = optionalId(data.localDeviceId);
  if (localDeviceId) {
    if (retries) throw new WorkspaceInputError("Local Agent schedules cannot retry automatically.");
    await authorizedDevice(tx, { ...scope, userId: scope.actorId, deviceId: localDeviceId,
      source: "SCHEDULED", kind: targetKind === "requests" ? "request" : targetKind }, false);
  }
  const nextRunAt = nextScheduleRun(rule, now);
  if (!nextRunAt) throw new WorkspaceInputError("There are no occurrences in the selected date range.");
  return { ...rule, localDeviceId, name, targetKind, targetId, targetName: target.input.name, targetRevision: target.revision,
    environmentId, environmentName: environment?.name ?? null, environmentRevision: environment?.revision ?? null,
    allowWrites: !target.readOnly, retries, nextRunAt };
}

export function writeSchedule(scope: Scope, data: Record<string, unknown>) {
  return inWorkspace(scope.workspaceId, scope.actorId, "edit", async (tx, access) => {
    await requireProject(tx, scope);
    const project = { ...projectWhere(scope), purpose: "TESTING" };
    if (data.action === "preview") {
      const now = new Date();
      return { upcoming: upcomingScheduleRuns(scheduleRules(data, now), now) };
    }
    const ensureCapacity = async () => {
      if (await tx.testSchedule.count({ where: { workspaceId: scope.workspaceId, purpose: "TESTING" } }) >= 100) {
        throw jsonResponse({ message: "Delete an existing schedule before creating another. This workspace has reached its schedule limit." }, 429);
      }
    };
    if (data.action === "create") {
      await ensureCapacity();
      return { schedule: await tx.testSchedule.create({ data: { ...scope, ...await reviewedValues(tx, access, scope, data) } }) };
    }
    const row = await tx.testSchedule.findFirst({ where: { ...project, id: idOf(data.id) } });
    if (!row) throw workspaceNotFound();
    if (data.revision !== row.revision) throw jsonResponse({ message: "This schedule changed. Refresh and try again." }, 409);
    if (row.allowWrites && access.role !== "OWNER" && !["pause", "cancel"].includes(String(data.action))) {
      throw jsonResponse({ message: "Only a workspace Owner may manage this write-capable schedule." }, 403);
    }
    const where = { id: row.id }, revision = { increment: 1 };
    if (row.localDeviceId && row.actorId !== access.userId && !["pause", "cancel", "delete"].includes(String(data.action))) {
      throw jsonResponse({ message: "Only the registered device owner may run or change a local schedule." }, 403);
    }
    if (data.action === "run") {
      if (!await ciReady(scope.workspaceId)) throw jsonResponse({ message: "No execution worker is ready for this workspace." }, 503);
      if (row.allowWrites && data.confirm !== true) throw new WorkspaceInputError("Confirm this execution may modify target data.");
      return { run: await enqueueSchedule(tx, row, { id: idOf(data.operation), intendedAt: new Date(), trigger: "manual", attempt: 0 }) };
    }
    if (data.action === "cancel") { await stopOccurrences(tx, row, idOf(data.runId)); return { cancelled: true }; }
    if (data.action === "duplicate") {
      await ensureCapacity();
      const { name, targetId, targetKind, targetName, targetRevision, environmentId, environmentName, environmentRevision,
        cadence, intervalMinutes, cron, timezone, startsAt, endsAt, anchor, missedPolicy, retries, allowWrites } = row;
      return { schedule: await tx.testSchedule.create({ data: { ...scope, name: `${name.slice(0, 90)} copy`, targetId, targetKind, targetName,
        targetRevision, localDeviceId: row.localDeviceId, environmentId, environmentName, environmentRevision, cadence, intervalMinutes, cron, timezone,
        startsAt, endsAt, anchor, missedPolicy, retries, allowWrites, paused: true } }) };
    }
    if (data.action === "rename") return { schedule: await tx.testSchedule.update({ where, data: { name: nameOf(data.name) } }) };
    if (data.action === "resume") {
      const nextRunAt = nextScheduleRun(row as ScheduleRules, new Date());
      if (!nextRunAt) throw new WorkspaceInputError("Edit the date range before resuming this schedule.");
      if (row.allowWrites && data.confirm !== true) throw new WorkspaceInputError("Confirm this schedule may modify target data.");
      return { schedule: await tx.testSchedule.update({ where, data: { ...end(), nextRunAt, paused: false, revision } }) };
    }
    if (data.action === "edit") {
      const values = await reviewedValues(tx, access, scope, data);
      await stopOccurrences(tx, row);
      return { schedule: await tx.testSchedule.update({ where, data: { ...end(), ...values, actorId: access.userId,
        nextRunAt: row.paused ? null : values.nextRunAt, revision } }) };
    }
    if (data.action === "pause" || data.action === "delete") {
      await stopOccurrences(tx, row);
      if (data.action === "delete") { await tx.testSchedule.delete({ where }); return { deleted: true }; }
      return { schedule: await tx.testSchedule.update({ where, data: { ...end(), paused: true, revision } }) };
    }
    throw new WorkspaceInputError("Choose a supported schedule action.");
  }, data.action !== "preview");
}
