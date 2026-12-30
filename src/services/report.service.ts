/** Purpose: Resolves authorized snapshots and maps retained evidence into the export schema. */

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { historyFilters, historyKinds, historyOutcomes, historySource, historyTime } from "@/features/workspace/history-data";
import { reportJUnitKinds, reportLimit, type ReportData, type ReportOptions, type ReportRun } from "@/features/workspace/report-data";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import { analyticsScope, executionAnalytics } from "./execution-analytics";
import { historyOrders, historyWhere } from "./history-query";
import { finite, reportObject, reportSanitizer } from "./report-sanitization";
import { workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

const link = { select: { projectId: true } } as const;
const summary = {
  id: true, projectId: true, name: true, environmentName: true, kind: true, status: true, startedAt: true, finishedAt: true, source: true, ciMetadata: true,
  durationMs: true, responseDurationMs: true, target: true, method: true, httpStatus: true, caseCount: true,
  assertionCount: true, assertionsPassed: true, definitionRevision: true, environmentRevision: true,
  project: { select: { name: true } }, request: link, suite: link, workflow: link,
  baseline: { select: { request: link } },
} satisfies Prisma.TestRunSelect;

const tooMuch = () => new WorkspaceInputError("This report is too large. Narrow the History filters or export fewer executions.");

export async function loadReport(tx: WorkspaceTransaction, workspaceId: string, options: ReportOptions): Promise<ReportData> {
  const { scope, sections, dataset, format } = options;
  const generatedAt = new Date().toISOString();
  if (scope.mode === "analytics") {
    const range = analyticsScope(new URLSearchParams(scope.query));
    const project = await tx.project.findUnique({ where: { id: range.projectId, workspaceId }, select: { name: true } });
    if (!project) throw workspaceNotFound();
    const metrics = await executionAnalytics(tx, workspaceId, range);
    const safe = reportSanitizer([project.name, metrics.slowest, metrics.failing]);
    return { schemaVersion: 1, type: "analytics", generatedAt, project: safe.text(project.name) ?? "Project",
      from: range.from.toISOString(), toExclusive: range.to.toISOString(), timeZone: range.timeZone,
      metrics: { ...metrics, slowest: metrics.slowest.map((row) => {
        const split = row.label.indexOf(" ");
        const endpoint = safe.endpoint(row.label.slice(split + 1));
        return { ...row, label: endpoint ? [split > -1 ? safe.text(row.label.slice(0, split), 16) : null, endpoint].filter(Boolean).join(" ") : "Endpoint unavailable" };
      }), failing: metrics.failing.map((row) => ({ ...row, label: safe.text(row.label, 300) ?? "Unnamed execution" })) } };
  }

  const filters = scope.mode === "filtered" ? historyFilters(new URLSearchParams(scope.query)) : null;
  const projectId = scope.mode === "filtered" ? filters?.projectId : scope.projectId;
  const cutoff = scope.mode === "filtered" ? historyTime(scope.cutoff) : null;
  const where: Prisma.TestRunWhereInput = scope.mode === "filtered" && filters ? {
    ...historyWhere(workspaceId, filters),
    AND: [{ startedAt: { lte: cutoff! } }, { OR: [{ finishedAt: null }, { finishedAt: { lte: cutoff! } }] }],
  } : { projectId: projectId ?? undefined, project: { workspaceId }, id: { in: "ids" in scope ? scope.ids : [] } };
  const project = projectId ? await tx.project.findUnique({ where: { id: projectId, workspaceId }, select: { name: true } }) : null;
  if (projectId && !project) throw workspaceNotFound();
  const rows = await tx.testRun.findMany({ where, orderBy: historyOrders[filters?.sort ?? "newest"],
    select: summary, take: reportLimit + 1 });
  if ("ids" in scope && rows.length !== scope.ids.length) throw workspaceNotFound();
  if (rows.length > reportLimit) throw tooMuch();
  const casePosition = scope.mode === "current" && scope.casePosition !== undefined ? scope.casePosition - 1 : null;
  if (casePosition !== null && rows[0]?.kind !== "SUITE") throw workspaceNotFound();
  if (format === "junit" && (!rows.length || rows.some(({ kind }) => !reportJUnitKinds.includes(kind)))) {
    throw new WorkspaceInputError("JUnit requires a selection containing only retained suites, cases or response assertions.");
  }
  const exportEvidence = sections.includes("evidence");
  const exportDifferences = sections.includes("differences") || dataset === "differences";
  const exportResults = sections.includes("results") || sections.includes("steps") || dataset === "tests" || dataset === "steps" || format === "junit";
  const includeRows = exportResults || exportEvidence || casePosition !== null;
  // Measure stored data before transferring JSON. Retained rows are immutable while they exist.
  const ids = rows.map(({ id }) => id);
  if (ids.length) {
    const sqlIds = Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
    const [size] = await tx.$queryRaw<{ bytes: number; results: number }[]>`
      SELECT COALESCE((SELECT SUM(octet_length(evidence::text)) FROM "TestRun" WHERE id IN (${sqlIds})), 0)::float8
        + CASE WHEN ${includeRows} THEN COALESCE(SUM(octet_length(details::text)), 0)::float8 ELSE 0 END AS bytes,
        COUNT(*)::int AS results FROM "TestResult" WHERE "runId" IN (${sqlIds})
          AND (${casePosition}::int IS NULL OR position = ${casePosition}::int)
    `;
    if (size.bytes > 4 * 1024 * 1024 || (includeRows && size.results > 1200)) throw tooMuch();
  }
  const captures = ids.length ? await tx.testRun.findMany({
    where: { ...where, id: { in: ids } },
    select: { id: true, evidence: true, results: includeRows ? { where: { position: casePosition ?? undefined }, orderBy: { position: "asc" }, select: {
      position: true, name: true, status: true, durationMs: true, httpStatus: true, details: true,
    } } : false },
  }) : [];
  if (captures.length !== rows.length) throw new WorkspaceInputError("History changed during export. Refresh and create the report again.");
  if (casePosition !== null && !captures[0]?.results?.length) throw workspaceNotFound();
  const byId = new Map(captures.map((capture) => [capture.id, capture]));
  const safe = reportSanitizer([rows.map(({ target }) => target), captures, project?.name]);
  const availability = (value: Record<string, unknown>, response: Record<string, unknown>) => {
    const capture = reportObject(response.capture);
    if (value.privateLocal === true) return "Local response synchronization was off";
    if (value.omitted === true) return "Capture omitted by History limits";
    if (capture.withheld === true || capture.binary === true) return "Response body withheld";
    if (capture.complete === false || capture.truncated === true || response.truncated === true) return "Response capture incomplete";
    return Object.keys(value).length ? "Captured" : "Capture unavailable";
  };

  const runs: ReportRun[] = rows.map((row) => {
    const retained = byId.get(row.id);
    const selectedCase = casePosition !== null ? retained?.results[0] : undefined;
    const raw = reportObject(selectedCase ? selectedCase.details : retained?.evidence);
    const execution = reportObject(raw.execution);
    const request = execution.executed ?? raw.request;
    const response = reportObject(raw.response ?? (execution.kind === "response" ? execution : null));
    const linked = (row.kind === "SUITE" || row.kind === "CASE" ? row.suite : row.kind === "WORKFLOW" ? row.workflow
      : row.kind === "REGRESSION" ? row.baseline?.request : row.request)?.projectId === row.projectId;
    const result = reportObject(raw.result);
    const baseline = reportObject(raw.baseline);
    const includeStepRows = row.kind === "WORKFLOW" ? sections.includes("steps") || dataset === "steps"
      : reportJUnitKinds.includes(row.kind) && (sections.includes("results") || dataset === "tests" || format === "junit");
    const evidence = (req: unknown, res: unknown) => ({ request: safe.capture(req, true),
      response: Object.keys(reportObject(res)).length ? safe.capture(res, false) : null });
    const name = selectedCase?.name ?? row.name;
    const scheduled = reportObject(row.ciMetadata);
    const savedAssertions = raw.assertionResults ?? raw.assertions;
    const assertionCount = selectedCase ? Array.isArray(savedAssertions) ? savedAssertions.length : null : row.assertionCount;
    const assertionsPassed = selectedCase ? Array.isArray(savedAssertions) ? savedAssertions.filter((item: unknown) => reportObject(item).passed === true).length : null : row.assertionsPassed;
    return {
      name: (name && !name.includes("://") ? safe.text(name, 140) : null) ?? historyKinds[row.kind],
      project: safe.text(row.project.name, 140) ?? "Project", environment: safe.text(row.environmentName, 140),
      kind: selectedCase ? "CASE" : row.kind, status: selectedCase?.status ?? row.status, startedAt: row.startedAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null,
      source: historySource(row.source), ...((row.source === "SCHEDULED" || row.source === "MONITORING") && { schedule: { id: safe.text(scheduled.scheduleId, 40),
        name: safe.text(scheduled.scheduleName, 140), intendedAt: safe.text(scheduled.intendedAt, 32), targetRevision: safe.text(scheduled.targetRevision, 120) } }),
      durationMs: finite(selectedCase?.durationMs ?? row.durationMs), responseMs: finite(selectedCase ? response.durationMs : row.responseDurationMs ?? response.durationMs),
      method: selectedCase ? safe.text(reportObject(request).method, 16) : row.method,
      endpoint: safe.endpoint(reportObject(request).url ?? (selectedCase ? null : row.target)),
      httpStatus: selectedCase ? selectedCase.httpStatus : row.httpStatus ?? finite(response.statusCode),
      definitionRevision: safe.text(row.definitionRevision, 60), environmentRevision: safe.text(row.environmentRevision, 60),
      definitionState: linked ? "available" : row.definitionRevision ? "deleted-or-unlinked" : "unavailable",
      caseCount: selectedCase ? 1 : row.caseCount, assertionCount, assertionsPassed,
      capture: availability(raw, response), message: safe.text(execution.message ?? raw.message, 2600),
      ...(exportEvidence && { evidence: { ...evidence(request, response), ...(raw.baseline != null && { baseline: safe.capture(baseline, false) }) } }),
      ...((includeStepRows || exportEvidence && retained?.results?.length) && { results: (retained?.results ?? []).map((item) => {
        const details = reportObject(item.details);
        const captured = reportObject(details.response);
        const req = reportObject(details.request);
        const assertions = details.assertionResults ?? details.assertions;
        const messages = reportObject(details.error).messages;
        return { position: item.position + 1, name: safe.text(item.name, 160) ?? "Result",
          status: item.status, durationMs: finite(item.durationMs), httpStatus: item.httpStatus,
          method: safe.text(req.method, 16), endpoint: safe.endpoint(req.url), capture: availability(details, captured),
          message: safe.text(details.message ?? (Array.isArray(messages) ? messages.join("\n") : null), 2600),
          assertions: includeStepRows && Array.isArray(assertions) ? assertions.flatMap((item: unknown) => {
            const assertion = reportObject(item);
            if (typeof assertion.passed !== "boolean") return [];
            const restricted = safe.pathIsSensitive(assertion.path);
            const assertionValue = (value: unknown) => restricted ? "[redacted]" : !exportEvidence &&
              (typeof value === "object" && value !== null || assertion.type === "body" && !assertion.path) ? "[detailed value omitted]" : safe.data(value);
            return [{ type: safe.text(assertion.type, 60) ?? "Assertion", passed: assertion.passed,
              path: safe.text(Array.isArray(assertion.path) ? assertion.path.join(".") : assertion.path, 300),
              expected: assertionValue(assertion.expected), actual: assertionValue(assertion.actual),
              message: restricted ? "Sensitive field assertion" : safe.text(assertion.message, 2600) ?? "" }];
          }) : [],
          ...(row.kind === "WORKFLOW" && { extractedVariables: Array.isArray(details.variables) ? details.variables.length : 0 }),
          ...(exportEvidence && { evidence: evidence(req, captured) }) };
      }) }),
      ...(row.kind === "REGRESSION" && exportDifferences && { regression: { status: safe.text(result.status, 40),
        baselineHttpStatus: finite(baseline.statusCode), observedHttpStatus: finite(response.statusCode),
        baselineResponseMs: finite(baseline.durationMs), observedResponseMs: finite(response.durationMs),
        differences: Array.isArray(result.differences) ? result.differences.map((item: unknown) => {
          const diff = reportObject(item);
          const restricted = safe.pathIsSensitive(diff.path);
          return { path: safe.text(diff.path, 400) ?? "(root)", category: safe.text(diff.category, 80) ?? "Unknown",
            severity: safe.text(diff.severity, 80) ?? "Unknown",
            ...(exportEvidence && { previous: restricted ? "[redacted]" : safe.data(diff.previous),
              current: restricted ? "[redacted]" : safe.data(diff.current) }) };
        }) : [] } }),
    };
  });
  if (format === "junit" && runs.some((run) => !run.results?.length)) {
    throw new WorkspaceInputError("Some selected executions have no retained case or assertion results. Select executions with test results.");
  }
  if (runs.length && ((dataset === "tests" && !runs.some(({ kind }) => reportJUnitKinds.includes(kind))) ||
      (dataset === "steps" && !runs.some(({ kind }) => kind === "WORKFLOW")) ||
      (dataset === "differences" && !runs.some(({ kind }) => kind === "REGRESSION")))) {
    throw new WorkspaceInputError("The selected scope does not contain executions for this CSV dataset.");
  }
  const applied: Record<string, string> | null = filters ? {
    ...(project && { project: safe.text(project.name) ?? "Project" }), ...(filters.kind && { kind: historyKinds[filters.kind] }),
    ...(filters.status && { outcome: historyOutcomes[filters.status] }), ...(filters.from && { from: filters.from.toISOString() }),
    ...(filters.to && { toExclusive: filters.to.toISOString() }), ...(filters.environment && { environment: filters.environment === "none" ? "No environment" : "Selected environment" }),
    ...(filters.search && { search: "Applied" }), sort: filters.sort,
  } : null;
  return { schemaVersion: 1, type: "executions", generatedAt, scope: scope.mode, cutoff: cutoff?.toISOString() ?? null, filters: applied, runs };
}
