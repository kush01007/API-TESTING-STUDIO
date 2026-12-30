/** Purpose: Lists, inspects, and deletes execution records within the authorized workspace. */

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { HistoryFilters, HistoryItem } from "@/features/workspace/history-data";
import { historyKinds, historyPageSize } from "@/features/workspace/history-data";
import { workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

const relation = { select: { id: true, projectId: true, name: true, updatedAt: true } } as const;
const summary = {
  id: true, projectId: true, name: true, kind: true, status: true, startedAt: true, durationMs: true, source: true, localDeviceName: true,
  target: true, method: true, httpStatus: true, caseCount: true, assertionCount: true, assertionsPassed: true, environmentName: true,
  project: { select: { name: true } }, environment: { select: { projectId: true, name: true } },
  request: relation, suite: relation, workflow: relation, baseline: { select: { id: true, name: true, updatedAt: true, request: relation } },
  configurationDigest: true, environmentId: true, environmentRevision: true, replayUnavailable: true,
} satisfies Prisma.TestRunSelect;
type Summary = Prisma.TestRunGetPayload<{ select: typeof summary }>;
export const historyOrders = {
  newest: [{ startedAt: "desc" }, { id: "desc" }], oldest: [{ startedAt: "asc" }, { id: "asc" }],
  slowest: [{ durationMs: "desc" }, { id: "desc" }], fastest: [{ durationMs: "asc" }, { id: "asc" }],
} satisfies Record<HistoryFilters["sort"], Prisma.TestRunOrderByWithRelationInput[]>;

export function historyWhere(workspaceId: string, filters: HistoryFilters): Prisma.TestRunWhereInput {
  const { projectId, environment, kind, status, source, from, to, search } = filters;
  const contains = search.replace(/[\\%_]/g, "\\$&");
  const match = { contains, mode: "insensitive" as const };
  return {
    projectId: projectId ?? undefined, project: { workspaceId }, kind, status, ...(source && { source }), startedAt: { gte: from, lt: to },
    ...(environment === "none" ? { environmentId: null, environmentName: null } : environment ? { environmentId: environment } : {}),
    ...(search && { OR: [{ name: match }, { target: match },
      { suite: { name: match, project: { workspaceId } } }, { workflow: { name: match, project: { workspaceId } } },
      { baseline: { name: match, request: { project: { workspaceId } } } },
      ...(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const).filter((method) => method === search.toUpperCase()).map((method) => ({ method })),
    ] }),
  };
}

function summaryItem(row: Summary): HistoryItem {
  const { project, request, suite, workflow, baseline, environment, environmentName, id, projectId, kind, status,
    startedAt, durationMs, method, target, httpStatus, caseCount, assertionCount, assertionsPassed } = row;
  return { id, projectId, kind, status, durationMs, method, target, httpStatus, caseCount, assertionCount, assertionsPassed, project: project.name,
    environment: environmentName ?? (environment?.projectId === row.projectId ? environment.name : null),
    name: (row.name && row.name !== target && row.name !== [method, target].filter(Boolean).join(" ") ? row.name : undefined) ??
      (suite?.projectId === row.projectId ? suite.name : undefined) ??
      (workflow?.projectId === row.projectId ? workflow.name : undefined) ??
      (baseline?.request.projectId === row.projectId ? baseline.name : undefined) ??
      (request?.projectId === row.projectId ? request.name : undefined) ?? historyKinds[kind],
    definitionKind: suite?.projectId === projectId ? "suite" : workflow?.projectId === projectId ? "workflow"
      : baseline?.request.projectId === projectId ? "baseline" : request?.projectId === projectId ? "request" : undefined,
    canReplay: Boolean(row.configurationDigest && !row.replayUnavailable && (!row.environmentRevision || row.environmentId)),
    startedAt: startedAt.toISOString(), source: row.source ?? "WEB", localDeviceName: row.localDeviceName,
  };
}

// Page first, then join only the selected run summaries. Full evidence and replay payloads stay in the inspector.
async function projectHistory(tx: WorkspaceTransaction, workspaceId: string, filters: HistoryFilters) {
  const { projectId, environment, kind, status, source, from, to } = filters;
  const order = {
    newest: Prisma.sql`"startedAt" DESC, id DESC`, oldest: Prisma.sql`"startedAt", id`,
    slowest: Prisma.sql`"durationMs" DESC, id DESC`, fastest: Prisma.sql`"durationMs", id`,
  }[filters.sort];
  return tx.$queryRaw<Summary[]>`
    WITH page AS (
      SELECT r.id, r."projectId", r.name, r.kind, r.status, r."startedAt", r."durationMs", r.source, r."localDeviceName",
        r.target, r.method, r."httpStatus", r."caseCount", r."assertionCount", r."assertionsPassed", r."environmentName",
        r."configurationDigest", r."environmentId", r."environmentRevision", r."replayUnavailable",
        r."requestId", r."suiteId", r."workflowId", r."baselineId", jsonb_build_object('name',p.name) AS project
      FROM "TestRun" r JOIN "Project" p ON p.id=r."projectId"
      WHERE p."workspaceId"=${workspaceId}::uuid AND r."projectId"=${projectId}::uuid
        ${kind ? Prisma.sql`AND r.kind=${kind}::"RunKind"` : Prisma.empty}
        ${status ? Prisma.sql`AND r.status=${status}::"ResultStatus"` : Prisma.empty}
        ${source ? Prisma.sql`AND r.source=${source}` : Prisma.empty}
        ${from ? Prisma.sql`AND r."startedAt">=${from}` : Prisma.empty}
        ${to ? Prisma.sql`AND r."startedAt"<${to}` : Prisma.empty}
        ${environment === "none" ? Prisma.sql`AND r."environmentId" IS NULL AND r."environmentName" IS NULL` :
          environment ? Prisma.sql`AND r."environmentId"=${environment}::uuid` : Prisma.empty}
      ORDER BY ${order} LIMIT ${historyPageSize + 1} OFFSET ${(filters.page - 1) * historyPageSize}
    )
    SELECT page.*, jsonb_build_object('name',e.name,'projectId',e."projectId") AS environment,
      jsonb_build_object('name',r.name,'projectId',r."projectId") AS request,
      jsonb_build_object('name',s.name,'projectId',s."projectId") AS suite,
      jsonb_build_object('name',w.name,'projectId',w."projectId") AS workflow,
      jsonb_build_object('name',b.name,'request',jsonb_build_object('projectId',br."projectId")) AS baseline
    FROM page LEFT JOIN "Environment" e ON e.id=page."environmentId" AND e."projectId"=page."projectId"
    LEFT JOIN "SavedRequest" r ON r.id=page."requestId" AND r."projectId"=page."projectId"
    LEFT JOIN "TestSuite" s ON s.id=page."suiteId" AND s."projectId"=page."projectId"
    LEFT JOIN "Workflow" w ON w.id=page."workflowId" AND w."projectId"=page."projectId"
    LEFT JOIN "RegressionBaseline" b ON b.id=page."baselineId"
    LEFT JOIN "SavedRequest" br ON br.id=b."requestId" AND br."projectId"=page."projectId"
    ORDER BY ${filters.sort === "newest" ? Prisma.sql`page."startedAt" DESC, page.id DESC` :
      filters.sort === "oldest" ? Prisma.sql`page."startedAt", page.id` :
      filters.sort === "slowest" ? Prisma.sql`page."durationMs" DESC, page.id DESC` : Prisma.sql`page."durationMs", page.id`}
  `;
}

export async function listHistory(tx: WorkspaceTransaction, workspaceId: string, filters: HistoryFilters) {
  const cutoff = new Date();
  const [rows, environments] = await Promise.all([
    filters.projectId && !filters.search ? projectHistory(tx, workspaceId, filters) : tx.testRun.findMany({ where: historyWhere(workspaceId, filters), orderBy: historyOrders[filters.sort], select: summary,
      skip: (filters.page - 1) * historyPageSize, take: historyPageSize + 1 }),
    tx.environment.findMany({ where: { projectId: filters.projectId ?? undefined, project: { workspaceId } },
      orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true }, take: 200 }),
  ]);
  return { items: rows.slice(0, historyPageSize).map(summaryItem), page: filters.page,
    hasMore: filters.page < 1000 && rows.length > historyPageSize, environments, cutoff: cutoff.toISOString() };
}

export async function inspectHistory(tx: WorkspaceTransaction, workspaceId: string, id: string) {
  const row = await tx.testRun.findUnique({ where: { id, project: { workspaceId } }, select: {
    ...summary, request: relation, actor: { select: { name: true } }, environmentId: true, environmentRevision: true,
    configurationDigest: true, definitionRevision: true, parentRunId: true, replayUnavailable: true, replay: true,
    evidence: true, ciMetadata: true, results: { orderBy: { position: "asc" }, select: {
      id: true, position: true, name: true, status: true, durationMs: true, httpStatus: true, details: true,
    }, take: 25 },
  } });
  if (!row) throw workspaceNotFound();
  const { request, suite, workflow, baseline, actor, environmentId, environmentRevision, evidence, results, configurationDigest,
    definitionRevision, parentRunId, replay, replayUnavailable } = row;
  const live = <T extends { id: string; updatedAt: Date; name: string }>(link: T | null, projectId?: string) =>
    link && projectId === row.projectId ? { id: link.id, name: link.name, revision: link.updatedAt.toISOString() } : null;
  const reason = environmentRevision && !environmentId ? "The environment used by this run was deleted."
    : replayUnavailable ?? (replay ? null : "This run did not archive a reusable configuration.");
  const linkedRequest = request ?? baseline?.request;
  return { ...summaryItem(row), actor: actor?.name ?? null, configurationDigest, definitionRevision, environmentRevision, parentRunId,
    request: live(linkedRequest ?? null, linkedRequest?.projectId), suite: live(suite, suite?.projectId),
    workflow: live(workflow, workflow?.projectId), baseline: live(baseline, baseline?.request.projectId),
    canReplay: Boolean(replay && !reason), replayUnavailable: reason, evidence, results,
    ciMetadata: row.ciMetadata };
}

export async function deleteHistory(tx: WorkspaceTransaction, workspaceId: string, ids: string[] | undefined,
  filters?: HistoryFilters, cutoff?: Date) {
  if (!ids && (!filters || !cutoff)) throw workspaceNotFound();
  const where = ids ? { id: { in: ids }, project: { workspaceId } } : {
    ...historyWhere(workspaceId, filters!),
    AND: [{ startedAt: { lte: cutoff } }, { OR: [{ finishedAt: null }, { finishedAt: { lte: cutoff } }] }],
  };
  const deleted = await tx.testRun.deleteMany({ where });
  if (ids && deleted.count !== ids.length) throw workspaceNotFound();
  return { deleted: deleted.count };
}
