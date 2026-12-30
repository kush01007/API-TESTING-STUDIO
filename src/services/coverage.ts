/** Purpose: Reads a tenant-scoped inventory and bounded execution projections for Coverage and Diagnosis. */

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { calculateCoverage, endpointKey, type Contract, type Definition, type Observation, type Registration } from "@/engine/coverage/coverage";
import { diagnose, failureGroups, type FailureEvidence, type Sample } from "@/engine/coverage/diagnosis";
import type { HistoryDetail } from "@/features/workspace/history-data";
import { optionalId } from "@/features/workspace/workspace-data";
import { analyticsScope } from "./execution-analytics";
import { reportObject } from "./report-sanitization";
import { workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";
import type { Snapshot } from "@/engine/contracts/model";

const inventoryLimit = 5000;
const definitionLimit = 12000;
const historyLimit = 10000;
const resultLimit = 25000;

export function contractOf(config: unknown): Contract | undefined {
  const { discovery, inventory } = reportObject(config);
  if (discovery) {
    const original = reportObject(discovery);
    return { kind: "Discovered", source: original.source as string, file: original.file as string, line: original.line as number,
      revision: original.revision as string, fields: original.fields as Contract["fields"], auth: original.auth === true,
      success: original.success as number, invalid: original.invalid as number, ...reportObject(original.observation) };
  }
  return inventory as Contract | undefined;
}

export function coverageScope(params: URLSearchParams) {
  const scope = analyticsScope(params);
  const environment = params.get("environment");
  return { ...scope, environment: environment === "none" ? environment : optionalId(environment) };
}

async function inventory(tx: WorkspaceTransaction, workspaceId: string, projectId: string) {

  type Saved = { id: string; name: string; method: string | null; url: string | null; updatedAt: string; config: unknown; auth: boolean };
  type Case = { id: string; name: string; updatedAt: string; requestId: string | null; test: Definition["cases"][number] };
  // Keep request bodies, credentials and assertion values out of the dashboard query.
  const test = Prisma.sql`jsonb_build_object('id', c.definition->>'id', 'name', c.name,
    'request', jsonb_build_object('method', c.definition #>> '{request,method}', 'url', c.definition #>> '{request,url}'),
    'assertions', (SELECT jsonb_agg(jsonb_build_object('type', rule->>'type', 'expected',
      CASE WHEN rule->>'type' = 'status' THEN rule->'expected' END))
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.definition->'assertions') = 'array'
        THEN c.definition->'assertions' ELSE '[]'::jsonb END) rule)) AS test`;
  // One scoped read avoids five sequential round trips inside the workspace transaction.
  type Inventory = {
    saved: Saved[]; tests: Case[]; steps: Case[]; environments: { id: string; name: string }[];
    recorded: { id: string; position: number; testId: string | null }[];
  };
  const [result] = await tx.$queryRaw<Inventory[]>`
    WITH saved AS (SELECT r.id, r.name, r.method, r.url, to_char(r."updatedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt",
      jsonb_build_object('discovery', r.config->'discovery', 'inventory', r.config->'inventory') AS config,
      COALESCE(r.config #>> '{auth,type}' <> 'none', false) AS auth
      FROM "SavedRequest" r JOIN "Project" p ON p.id = r."projectId"
      WHERE p."workspaceId" = ${workspaceId}::uuid AND p.id = ${projectId}::uuid ORDER BY r.id LIMIT ${inventoryLimit + 1}),
    tests AS (SELECT s.id, s.name, to_char(s."updatedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt", s."requestId", c.position, ${test}
      FROM "TestSuite" s JOIN "TestCase" c ON c."suiteId" = s.id JOIN "Project" p ON p.id = s."projectId"
      WHERE p."workspaceId" = ${workspaceId}::uuid AND p.id = ${projectId}::uuid
      ORDER BY s.id, c.position LIMIT ${definitionLimit + 1}),
    steps AS (SELECT s.id, s.name, to_char(s."updatedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt", c."requestId", c.position, ${test}
      FROM "Workflow" s JOIN "WorkflowStep" c ON c."workflowId" = s.id JOIN "Project" p ON p.id = s."projectId"
      WHERE p."workspaceId" = ${workspaceId}::uuid AND p.id = ${projectId}::uuid
      ORDER BY s.id, c.position LIMIT ${definitionLimit + 1}),
    recorded AS (
      SELECT DISTINCT COALESCE(r."suiteId", r."workflowId") AS id, t.position, t.details->>'testId' AS "testId"
      FROM "TestRun" r JOIN "Project" p ON p.id = r."projectId" JOIN "TestResult" t ON t."runId" = r.id
      LEFT JOIN "TestSuite" s ON s.id = r."suiteId" AND s."projectId" = p.id
      LEFT JOIN "Workflow" w ON w.id = r."workflowId" AND w."projectId" = p.id
      WHERE p.id = ${projectId}::uuid AND p."workspaceId" = ${workspaceId}::uuid
        AND r."definitionRevision" = to_char(COALESCE(s."updatedAt", w."updatedAt"), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        AND t.status IN ('PASS','FAIL') AND t."httpStatus" IS NOT NULL
      LIMIT ${resultLimit + 1}),
    environments AS (
      SELECT e.id, e.name FROM "Environment" e JOIN "Project" p ON p.id=e."projectId"
      WHERE p.id=${projectId}::uuid AND p."workspaceId"=${workspaceId}::uuid
    )
    SELECT
      (SELECT coalesce(jsonb_agg(saved ORDER BY id),'[]') FROM saved) AS saved,
      (SELECT coalesce(jsonb_agg(tests ORDER BY id,position),'[]') FROM tests) AS tests,
      (SELECT coalesce(jsonb_agg(steps ORDER BY id,position),'[]') FROM steps) AS steps,
      (SELECT coalesce(jsonb_agg(recorded),'[]') FROM recorded) AS recorded,
      (SELECT coalesce(jsonb_agg(environments ORDER BY name),'[]') FROM environments) AS environments
  `;
  const { saved, tests, steps, environments, recorded } = result;

  const requests: Registration[] = saved.slice(0, inventoryLimit).map((row) => ({
    id: row.id, name: row.name, method: row.method ?? "", url: row.url?.split(/[?#]/, 1)[0] ?? "",
    revision: row.updatedAt, contract: contractOf(row.config),
    auth: row.auth,
  }));
  const definitions = new Map<string, Definition>();
  const seen = new Set(recorded.map((item) => item.id + ":" + (item.testId ?? item.position)));
  function register(parent: Case, workflow: boolean) {
    const definition = definitions.get(parent.id) ?? { id: parent.id, name: parent.name, requestId: parent.requestId,
      revision: parent.updatedAt, workflow, cases: [] };
    if (parent.test?.request && Array.isArray(parent.test.assertions)) {
      const retained = recorded.length > resultLimit ? undefined : seen.has(parent.id + ":" + (parent.test.id ?? definition.cases.length))
        || seen.has(parent.id + ":" + definition.cases.length);
      definition.cases.push({ ...parent.test, requestId: parent.requestId, retained });
    }
    definitions.set(parent.id, definition);
  }
  for (const row of tests.slice(0, definitionLimit)) register(row, false);
  for (const row of steps.slice(0, definitionLimit)) register(row, true);
  return { requests, definitions: [...definitions.values()], environments,
    limited: saved.length > inventoryLimit || tests.length > definitionLimit || steps.length > definitionLimit || recorded.length > resultLimit };
}

type Projection = Omit<Observation, "date"> & {
  date: Date; digest: string | null; environmentId: string | null; envRevision: string | null;
  failure: FailureEvidence | null;
};

// Read only the fields needed for classification. Never select full responses, replay plans or credentials.
async function evidence(tx: WorkspaceTransaction, workspaceId: string, scope: ReturnType<typeof coverageScope>, focus?: string) {
  const { projectId, from, to, timeZone, environment, source } = scope;
  const rows = await tx.$queryRaw<Projection[]>`
    WITH runs AS MATERIALIZED (
      SELECT r.id, r."startedAt", r.kind, r.status, r.method, r.target, r."httpStatus", r.name, r.source,
        r."requestId", r."suiteId", r."workflowId", r."baselineId", r."environmentId", r."environmentRevision",
        r."environmentName", r."definitionRevision", r."configurationDigest", r."assertionCount",
        r."regressionDetected", CASE WHEN r.kind IN ('REQUEST','REGRESSION') THEN r.evidence END AS evidence
      FROM "TestRun" r JOIN "Project" p ON p.id = r."projectId"
      WHERE p."workspaceId" = ${workspaceId}::uuid AND p.id = ${projectId}::uuid
        AND r."startedAt" >= ${from} AND r."startedAt" < ${to}
        ${source ? Prisma.sql`AND r.source = ${source}` : Prisma.empty}
        ${environment === "none" ? Prisma.sql`AND r."environmentId" IS NULL AND r."environmentRevision" IS NULL`
          : environment ? Prisma.sql`AND r."environmentId" = ${environment}::uuid` : Prisma.empty}
        ${focus ? Prisma.sql`AND r."configurationDigest" = ${focus}` : Prisma.empty}
      ORDER BY r."startedAt" DESC, r.id DESC LIMIT ${focus ? 200 : historyLimit + 1}
    ), details AS (
      SELECT r.*, t.position, COALESCE(t.name, r.name, r.kind::text) AS label, COALESCE(t.status, r.status) AS outcome,
        COALESCE(t."httpStatus", CASE WHEN t.id IS NULL THEN r."httpStatus" END) AS http,
        COALESCE(t.details, r.evidence) AS d
      FROM runs r LEFT JOIN "TestResult" t ON t."runId" = r.id
    )
    SELECT id, "startedAt" AS date, to_char("startedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS day,
      label AS name, kind, outcome AS status, position, http, source, "environmentId", "environmentName" AS environment,
      d->>'testId' AS "testId",
      "environmentRevision" AS "envRevision", "requestId", "configurationDigest" AS digest,
      COALESCE("workflowId", "suiteId", "baselineId") AS "definitionId", "definitionRevision" AS revision,
      COALESCE(d #>> '{request,method}', CASE WHEN position IS NULL THEN method::text END) AS method,
      COALESCE(d #>> '{request,url}', CASE WHEN position IS NULL THEN target END) AS url,
      CASE WHEN jsonb_typeof(a) = 'array' THEN jsonb_array_length(a) ELSE COALESCE("assertionCount", 0) END AS assertions,
      CASE WHEN outcome IN ('FAIL','ERROR') THEN jsonb_build_object(
        'kind', kind, 'http', http, 'regression', "regressionDetected",
        'execution', jsonb_build_object('kind', e->>'kind', 'failure', e->>'failure', 'bodyFormat', e->>'bodyFormat', 'message', left(e->>'message', 400)),
        'error', jsonb_build_object('kind', d #>> '{error,kind}', 'messages', jsonb_build_array(left(d #>> '{error,messages,0}', 400))),
        'message', left(d->>'message', 400),
        'assertions', (SELECT jsonb_agg(jsonb_build_object('type', item->>'type', 'passed', false, 'expected',
          CASE WHEN jsonb_typeof(item->'expected') = 'number' THEN item->'expected' END, 'path', item->'path', 'message', left(item->>'message', 200)))
          FROM (SELECT item FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a) = 'array' THEN a ELSE '[]'::jsonb END) item
            WHERE item->>'passed' = 'false' LIMIT 1) failed)
      ) END AS failure
    FROM details
    CROSS JOIN LATERAL (SELECT COALESCE(d->'assertionResults', d->'assertions') AS a,
      COALESCE(d->'execution', d->'response', d) AS e) fields
    ORDER BY "startedAt" DESC, id DESC, position LIMIT ${resultLimit + 1}`;
  const limited = rows.length > resultLimit || new Set(rows.map((row) => row.id)).size > historyLimit;
  return { rows: rows.slice(0, resultLimit), limited };
}

function sample(row: Projection): Sample {
  const endpoint = endpointKey(row.method, row.url);
  const owner = row.definitionId ?? row.requestId;
  const scope = JSON.stringify([owner, row.kind, row.position, row.name, endpoint, row.source, row.environmentId, row.envRevision]);
  // An unversioned or detached record cannot establish comparable test conditions.
  const condition = owner && row.digest && row.revision && (!row.envRevision || row.environmentId)
    ? JSON.stringify([scope, row.revision, row.digest]) : null;
  const diagnosis = row.failure ? diagnose(row.failure) : undefined;
  return { id: row.id, date: row.date.toISOString(), name: row.name, endpoint, environment: row.environment,
    source: row.source, position: row.position, http: row.http, scope, condition, status: row.status, diagnosis };
}

function publicGroups(rows: Projection[]) {
  return failureGroups(rows.map(sample)).map(({ latest, prior, ...group }) => {
    const visible = (item: Sample) => {
      return { id: item.id, name: item.name, date: item.date, endpoint: item.endpoint, environment: item.environment,
        source: item.source, position: item.position, http: item.http, status: item.status, diagnosis: item.diagnosis };
    };
    return { ...group, latest: visible(latest), prior: prior && visible(prior) };
  });
}

export async function coverageDashboard(tx: WorkspaceTransaction, workspaceId: string, scope: ReturnType<typeof coverageScope>) {
  const { projectId } = scope;
  if (!await tx.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } })) throw workspaceNotFound();
  const [catalog, history, contracts] = await Promise.all([inventory(tx, workspaceId, projectId), evidence(tx, workspaceId, scope),
    tx.apiContract.findMany({ where: { projectId, project: { workspaceId } }, select: { id: true, name: true, baseline: true,
      versions: { select: { number: true }, orderBy: { number: "desc" }, take: 1 } }, take: 20 })]);
  if (scope.environment && scope.environment !== "none" && !catalog.environments.some((item) => item.id === scope.environment)) throw workspaceNotFound();
  const observations = history.rows.map(({ date, day, id, name, kind, source, environment, method, url, requestId, definitionId, revision, position, testId, status, http, assertions }) =>
    ({ date: date.toISOString(), day, id, name, kind, source, environment, method, url: url?.split(/[?#]/, 1)[0] ?? null, requestId, definitionId, revision, position, testId, status, http, assertions }));
  const result = calculateCoverage(catalog.requests, catalog.definitions, observations);
  const versions = contracts.length ? await tx.contractVersion.findMany({ where: { OR: contracts.map((item) => ({
    contractId: item.id, number: item.baseline ?? item.versions[0]?.number,
  })) }, select: { id: true, number: true, contractId: true, snapshot: true } }) : [];
  const saved = new Set(result.endpoints.map((row) => row.key));
  const checks = versions.length ? await tx.contractCheck.groupBy({ by: ["versionId", "operation"], where: {
    versionId: { in: versions.map((item) => item.id) }, status: { in: ["Passed", "Violation"] },
    run: { projectId, project: { workspaceId }, startedAt: { gte: scope.from, lt: scope.to }, source: scope.source,
      ...(scope.environment === "none" ? { environmentId: null, environmentRevision: null } : scope.environment ? { environmentId: scope.environment } : {}) },
  } }) : [];
  const coverage = versions.map((item) => {
    const contract = contracts.find((entry) => entry.id === item.contractId)!;
    const operations = (item.snapshot as unknown as Snapshot).operations;
    const keys = new Set(operations.map((op) => endpointKey(op.method, op.path)));
    return { id: contract.id, name: contract.name, version: item.number, approved: !!contract.baseline,
      total: keys.size, registered: [...keys].filter((key) => saved.has(key)).length,
      validated: new Set(checks.filter((check) => check.versionId === item.id).map((check) => check.operation)).size };
  });
  return { ...result, coverage, environments: catalog.environments, limited: catalog.limited || history.limited,
    groups: publicGroups(history.rows).slice(0, 500), groupLimit: 500 };
}

export type Dashboard = Awaited<ReturnType<typeof coverageDashboard>>;

export async function runDiagnosis(tx: WorkspaceTransaction, workspaceId: string, projectId: string, id: string) {
  const run = await tx.testRun.findFirst({ where: { id, projectId, project: { workspaceId } }, select: {
    startedAt: true, configurationDigest: true, name: true, kind: true, status: true, httpStatus: true, evidence: true,
    contractChecks: { where: { status: "Violation" }, select: { position: true, operation: true }, take: 25 },
    regressionDetected: true, results: { select: { position: true, name: true, status: true, httpStatus: true, details: true },
      take: 25, orderBy: { position: "asc" } },
  } });
  if (!run) throw workspaceNotFound();
  const data = run.evidence as HistoryDetail["evidence"];
  const failed = run.results.filter(({ status }) => status === "FAIL" || status === "ERROR");
  const contractFailure = (position: number) => run.contractChecks.find((item) => item.position === position);
  const cases = failed.map((item) => {
    const details = item.details as HistoryDetail["results"][number]["details"];
    return { position: item.position, name: item.name, diagnosis: diagnose({
      kind: run.kind, http: item.httpStatus, assertions: details.assertionResults ?? details.assertions,
      execution: details.response, error: details.error, message: details.message, contract: contractFailure(item.position)?.operation,
    }) };
  });
  if (!cases.length && (run.status === "FAIL" || run.status === "ERROR")) {
    const response = data?.execution ?? data?.response;
    cases.push({ position: -1, name: run.name ?? "Execution", diagnosis: diagnose({ kind: run.kind, http: run.httpStatus,
      execution: response, regression: !!run.regressionDetected, differences: data?.result?.differences, contract: contractFailure(-1)?.operation }) });
  }
  if (!run.configurationDigest) return { cases, groups: [] };
  const to = new Date(+run.startedAt + 1);
  const scope = { projectId, from: new Date(+to - 90 * 86400000), to, timeZone: "UTC", environment: null };
  const recent = await evidence(tx, workspaceId, scope, run.configurationDigest);
  const groups = publicGroups(recent.rows).filter((group) => group.failures.some((failure) => failure.id === id));
  return { cases, groups };
}

export type RunDiagnosis = Awaited<ReturnType<typeof runDiagnosis>>;
