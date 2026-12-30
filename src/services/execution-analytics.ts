/** Purpose: Aggregates project-scoped execution outcomes and HTTP samples in PostgreSQL. */

import "server-only";
import type { AnalyticsData } from "@/features/workspace/history-data";
import { historySources, historyTime, type HistorySource } from "@/features/workspace/history-data";
import { idOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";

export function analyticsScope(params: URLSearchParams) {
  const projectId = idOf(params.get("project"));
  const from = historyTime(params.get("from") ?? "");
  const to = historyTime(params.get("to") ?? "");
  const timeZone = params.get("timezone") ?? "UTC";
  if (+to <= +from || +to - +from > 367 * 86400000) throw new WorkspaceInputError("Choose a range of up to 366 calendar days.");
  try {
    if (!/^[A-Za-z0-9_+/-]{1,64}$/.test(timeZone)) throw new Error();
    new Intl.DateTimeFormat("en", { timeZone });
  } catch { throw new WorkspaceInputError("Choose a valid time zone."); }
  const source = params.get("source") || null;
  if (source && !Object.hasOwn(historySources, source)) throw new WorkspaceInputError("Choose a supported execution source.");
  return { projectId, from, to, timeZone, ...(source && { source: source as HistorySource }) };
}

export async function executionAnalytics(tx: WorkspaceTransaction, workspaceId: string, scope: ReturnType<typeof analyticsScope>) {
  const { projectId, from, to, timeZone } = scope;
  // Authorization and aggregation share a snapshot. An authorized empty project still returns zero counts.
  const rows = await tx.$queryRaw<{ metrics: AnalyticsData }[]>`
    WITH project_scope AS MATERIALIZED (
      SELECT id FROM "Project" WHERE id = ${projectId}::uuid AND "workspaceId" = ${workspaceId}::uuid
    ), runs AS MATERIALIZED (
      SELECT r.id, r.kind, r.status, r."caseCount", r."assertionCount", r."assertionsPassed", r."regressionDetected",
             r.method, r.target, r."httpStatus", r."responseDurationMs",
             CASE WHEN r.kind = 'REGRESSION' AND r."httpStatus" IS NULL THEN r.evidence#>'{response,statusCode}' END AS legacy_status,
             CASE WHEN r.kind = 'REGRESSION' AND r."responseDurationMs" IS NULL THEN r.evidence#>'{response,durationMs}' END AS legacy_duration,
             COALESCE(r."name", s."name", w."name", CASE WHEN br.id IS NOT NULL THEN b."name" END, r."kind"::text) AS label,
             to_char(timezone(${timeZone}::text, r."startedAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day
      FROM "TestRun" r
      JOIN project_scope p ON p."id" = r."projectId"
      LEFT JOIN "TestSuite" s ON s."id" = r."suiteId" AND s."projectId" = p."id"
      LEFT JOIN "Workflow" w ON w."id" = r."workflowId" AND w."projectId" = p."id"
      LEFT JOIN "RegressionBaseline" b ON b."id" = r."baselineId"
      LEFT JOIN "SavedRequest" br ON br."projectId" = p."id" AND br."id" = b."requestId"
      WHERE r."projectId" = ${projectId}::uuid AND r."startedAt" >= ${from} AND r."startedAt" < ${to}
        AND (${scope.source ?? null}::text IS NULL OR r.source = ${scope.source ?? null}::text)
    ),
    cases AS MATERIALIZED (
      SELECT t."httpStatus", r.day, r."kind", r."caseCount", r."assertionCount",
             COALESCE(t."responseDurationMs", CASE WHEN jsonb_typeof(t.details#>'{response,durationMs}') = 'number'
               THEN (t.details#>>'{response,durationMs}')::double precision END) AS duration,
             NULLIF(concat_ws(' ', t.details#>>'{request,method}', split_part(t.details#>>'{request,url}', '?', 1)), '') AS endpoint,
             CASE WHEN r."assertionCount" IS NULL THEN COALESCE(t.details->'assertionResults', t.details->'assertions') END AS assertions
      FROM "TestResult" t JOIN runs r ON t."runId" = r.id
    ),
    responses AS MATERIALIZED (
      SELECT day, "httpStatus" status, duration, endpoint
      FROM cases WHERE "httpStatus" IS NOT NULL
      UNION ALL
      SELECT day, COALESCE("httpStatus", CASE WHEN jsonb_typeof(legacy_status) = 'number' THEN legacy_status::int END),
             COALESCE("responseDurationMs", CASE WHEN jsonb_typeof(legacy_duration) = 'number' THEN legacy_duration::double precision END),
             NULLIF(concat_ws(' ', "method"::text, split_part(target, '?', 1)), '')
      FROM runs WHERE "kind" IN ('REQUEST', 'REGRESSION')
    ),
    legacy_assertions AS (
      SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE entry->>'passed' = 'true')::int AS passed
      FROM cases CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(assertions) = 'array' THEN assertions ELSE '[]'::jsonb END
      ) entry WHERE "assertionCount" IS NULL
    ),
    outcomes AS (
      SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'PASS')::int AS passed, COUNT(*) FILTER (WHERE status = 'FAIL')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'ERROR')::int AS errors, COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
        COUNT(*) FILTER (WHERE status = 'SKIPPED')::int AS skipped,
        COUNT(*) FILTER (WHERE COALESCE("regressionDetected", kind = 'REGRESSION' AND status = 'FAIL'))::int AS regressions,
        COALESCE(SUM("caseCount"), 0)::int + (SELECT COUNT(*)::int FROM cases WHERE "caseCount" IS NULL AND kind IN ('CASE', 'SUITE')) AS "testCases",
        COALESCE(SUM("assertionCount"), 0)::int + (SELECT total FROM legacy_assertions) AS assertions,
        COALESCE(SUM("assertionsPassed"), 0)::int + (SELECT passed FROM legacy_assertions) AS "assertionsPassed"
      FROM runs
    ),
    durations AS (
      SELECT AVG(duration) AS average, percentile_cont(0.5) WITHIN GROUP (ORDER BY duration) AS median,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY duration) AS p95 FROM responses WHERE duration IS NOT NULL
    ),
    daily_http AS (
      SELECT day, AVG(duration) AS duration, percentile_cont(0.5) WITHIN GROUP (ORDER BY duration) AS median,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY duration) AS p95 FROM responses WHERE duration IS NOT NULL GROUP BY day
    ),
    calendar AS (
      SELECT to_char(date, 'YYYY-MM-DD') AS day FROM generate_series(
        timezone(${timeZone}::text, ${from.toISOString()}::timestamptz)::date::timestamp,
        timezone(${timeZone}::text, ${to.toISOString()}::timestamptz - interval '1 millisecond')::date::timestamp,
        interval '1 day'
      ) AS date
    ),
    activity AS (
      SELECT c.day label, COUNT(r.id)::int AS count, h.duration, h.median, h.p95,
        COUNT(*) FILTER (WHERE status = 'PASS')::int AS passed, COUNT(*) FILTER (WHERE status = 'FAIL')::int AS failed,
        COUNT(*) FILTER (WHERE status = 'ERROR')::int AS errors, COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
        COUNT(*) FILTER (WHERE status = 'SKIPPED')::int AS skipped,
        COUNT(*) FILTER (WHERE COALESCE("regressionDetected", kind = 'REGRESSION' AND status = 'FAIL'))::int AS regressions
      FROM calendar c LEFT JOIN runs r ON r.day = c.day LEFT JOIN daily_http h ON h.day = c.day
      GROUP BY c.day, h.duration, h.median, h.p95
    ),
    status_counts AS (SELECT status, COUNT(*)::int AS count FROM responses WHERE status IS NOT NULL GROUP BY status),
    slowest AS (
      SELECT endpoint label, COUNT(*)::int AS count, AVG(duration) AS duration
      FROM responses WHERE endpoint IS NOT NULL AND duration IS NOT NULL
      GROUP BY endpoint HAVING COUNT(*) >= 2 ORDER BY duration DESC, label LIMIT 10
    ),
    failing AS (
      SELECT kind::text || ' · ' || label AS label, COUNT(*)::int AS count, COUNT(*) FILTER (WHERE status = 'FAIL')::int AS failed
      FROM runs WHERE kind IN ('REQUEST', 'SUITE') GROUP BY kind, runs.label
      HAVING COUNT(*) FILTER (WHERE status = 'FAIL') > 0 ORDER BY failed DESC, label LIMIT 10
    )
    SELECT to_jsonb(o) || to_jsonb(d) || jsonb_build_object(
      'successRate', o.passed::float / NULLIF(o.passed + o.failed + o.errors, 0),
      'assertionPassRate', o."assertionsPassed"::float / NULLIF(o.assertions, 0),
      'activity', COALESCE((SELECT jsonb_agg(a ORDER BY label) FROM activity a), '[]'::jsonb),
      'httpStatuses', COALESCE((SELECT jsonb_agg(s ORDER BY status) FROM status_counts s), '[]'::jsonb),
      'slowest', COALESCE((SELECT jsonb_agg(s ORDER BY duration DESC, label) FROM slowest s), '[]'::jsonb),
      'failing', COALESCE((SELECT jsonb_agg(f ORDER BY failed DESC, label) FROM failing f), '[]'::jsonb)
    ) AS metrics FROM project_scope CROSS JOIN outcomes o CROSS JOIN durations d
  `;
  if (!rows.length) throw workspaceNotFound();
  return rows[0].metrics;
}
