/** Purpose: Manages authorized contract snapshots, explicit approvals, comparisons and request links. */

import "server-only";
import { compareContracts } from "@/engine/contracts/comparison";
import { matchOperations, stable, type Snapshot } from "@/engine/contracts/model";
import { descriptionOf, idOf, nameOf, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { storedJson, requireRevision } from "./automation.service";
import { contractAlert, assess, retainChecks } from "./contract-execution";
import { workspaceNotFound, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";
import type { HistoryDetail } from "@/features/workspace/history-data";

const versionFields = { id: true, number: true, label: true, source: true, revision: true, createdAt: true };
const select = { id: true, name: true, description: true, baseline: true, mode: true, failViolation: true, failBreaking: true,
  updatedAt: true, versions: { select: versionFields, orderBy: { number: "desc" as const } } };
const snapshot = (value: unknown) => value as Snapshot;
const scope = (workspaceId: string, projectId: string) => ({ projectId, project: { workspaceId } });
const invalid = (message: string) => new WorkspaceInputError(message);
const asNumber = (input: unknown) => {
  if (!Number.isSafeInteger(Number(input)) || Number(input) < 1) throw invalid("Choose a saved version.");
  return Number(input);
};
type Review = { action: "review" | "approve"; from: number; to: number; date: string; actor: string };
const reviewsOf = (value: unknown) => value as Review[];

async function requireProject(tx: WorkspaceTransaction, workspaceId: string, projectId: string) {
  if (!await tx.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } })) throw workspaceNotFound();
}

async function find(tx: WorkspaceTransaction, workspaceId: string, projectId: string, id: string) {
  const contract = await tx.apiContract.findFirst({ where: { ...scope(workspaceId, projectId), id }, select: { ...select, reviews: true } });
  if (!contract) throw workspaceNotFound();
  return contract;
}

async function version(tx: WorkspaceTransaction, contractId: string, number: number) {
  const row = await tx.contractVersion.findUnique({ where: { contractId_number: { contractId, number } } });
  if (!row) throw workspaceNotFound();
  return { ...row, snapshot: snapshot(row.snapshot) };
}

function compare(a: Snapshot, b: Snapshot) {
  try { return compareContracts(a, b); }
  catch { throw invalid("The comparison is too large. Narrow the specification before continuing."); }
}

export async function contractCatalog(tx: WorkspaceTransaction, workspaceId: string, projectId: string) {
  await requireProject(tx, workspaceId, projectId);
  const items = await tx.apiContract.findMany({ where: scope(workspaceId, projectId), select, orderBy: { name: "asc" }, take: 20 });
  if (!items.length) return [];
  const versions = await tx.$queryRaw<{ id: string; operations: number; validated: number; violations: number }[]>`
    SELECT v.id, jsonb_array_length(v.snapshot->'operations') AS operations,
      count(DISTINCT c.operation) FILTER (WHERE c.status IN ('Passed','Violation'))::int AS validated,
      count(*) FILTER (WHERE c.status='Violation')::int AS violations
    FROM "ContractVersion" v JOIN "ApiContract" a ON a.id=v."contractId"
    JOIN "Project" p ON p.id=a."projectId" LEFT JOIN "ContractCheck" c ON c."versionId"=v.id
    WHERE p.id=${projectId}::uuid AND p."workspaceId"=${workspaceId}::uuid
      AND v.number=(SELECT max(number) FROM "ContractVersion" WHERE "contractId"=a.id)
    GROUP BY v.id`;
  return items.map((item) => {
    const counts = versions.find((row) => row.id === item.versions[0]?.id);
    return { ...item, operations: counts?.operations ?? 0, validated: counts?.validated ?? 0,
      violations: counts?.violations ?? 0, updatedAt: item.updatedAt.toISOString() };
  });
}

export async function contractComparison(tx: WorkspaceTransaction, workspaceId: string, projectId: string, id: string, from?: number, to?: number) {
  const contract = await find(tx, workspaceId, projectId, id);
  const latest = contract.versions[0].number;
  const previous = from ?? contract.baseline ?? contract.versions[1]?.number ?? latest;
  const current = to ?? latest;
  if (previous === current && !contract.versions.some((row) => row.number === previous)) throw workspaceNotFound();
  const changes = previous === current ? [] : compare((await version(tx, id, previous)).snapshot, (await version(tx, id, current)).snapshot);
  return { id, name: contract.name, from: previous, to: current, changes, breaking: changes.filter((item) => item.severity === "Breaking").length,
    acknowledged: reviewsOf(contract.reviews).some((item) => item.action === "review" && item.from === previous && item.to === current) };
}

export async function contractGates(tx: WorkspaceTransaction, workspaceId: string, projectId: string, force: boolean) {
  const contracts = await tx.apiContract.findMany({ where: { ...scope(workspaceId, projectId), ...(force ? {} : { failBreaking: true }) },
    select: { id: true, baseline: true }, take: 20 });
  const results = [];
  for (const entry of contracts) {
    if (!entry.baseline) continue;
    const { id, from, to, breaking, changes } = await contractComparison(tx, workspaceId, projectId, entry.id, entry.baseline);
    results.push({ id, from, to, breaking, review: changes.filter((item) => item.severity === "Review").length });
  }
  return results;
}

export async function contractDetail(tx: WorkspaceTransaction, workspaceId: string, projectId: string, id: string, params: URLSearchParams) {
  const contract = await find(tx, workspaceId, projectId, id);
  const selected = await version(tx, id, params.has("version") ? asNumber(params.get("version")) : contract.versions[0].number);
  const from = params.has("from") ? asNumber(params.get("from")) : undefined;
  const to = params.has("to") ? asNumber(params.get("to")) : undefined;
  const filter = { versionId: selected.id, run: scope(workspaceId, projectId) };
  const checkFilter = params.get("violations") === "1" ? { ...filter, status: "Violation" } : filter;
  const page = Math.min(1000, Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1));
  type Definition = { id: string; name: string; requestId: string | null; method: string; url: string; child: string };
  const [comparison, counts, checks, requests, suites, steps, baselines, schedules, jobs, recent] = await Promise.all([
    contractComparison(tx, workspaceId, projectId, id, from, to),
    tx.contractCheck.groupBy({ by: ["operation", "status"], where: filter, _count: true }),
    tx.contractCheck.findMany({ where: checkFilter, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * 30, take: 31,
      select: { id: true, runId: true, status: true, operation: true, position: true, issues: true, createdAt: true,
        run: { select: { name: true, source: true, kind: true, environmentName: true } } } }),
    tx.$queryRaw<{ id: string; name: string; method: string | null; url: string | null; updatedAt: Date;
      auth: string | null; observedAt: string | null; contractLink: { contractId: string; operation: string } | null }[]>`
      SELECT r.id, r.name, r.method, r.url, r."updatedAt", r.config#>>'{auth,type}' AS auth,
        r.config#>>'{discovery,observation,observedAt}' AS "observedAt",
        CASE WHEN l."contractId" IS NOT NULL THEN jsonb_build_object('contractId',l."contractId",'operation',l.operation) END AS "contractLink"
      FROM "SavedRequest" r JOIN "Project" p ON p.id=r."projectId" LEFT JOIN "ContractLink" l ON l."requestId"=r.id
      WHERE p.id=${projectId}::uuid AND p."workspaceId"=${workspaceId}::uuid LIMIT 5001`,
    tx.$queryRaw<Definition[]>`SELECT s.id, s.name, s."requestId", c.name AS child,
      c.definition #>> '{request,method}' AS method, c.definition #>> '{request,url}' AS url
      FROM "TestSuite" s JOIN "TestCase" c ON c."suiteId"=s.id JOIN "Project" p ON p.id=s."projectId"
      WHERE p.id=${projectId}::uuid AND p."workspaceId"=${workspaceId}::uuid ORDER BY s.id, c.position LIMIT 1001`,
    tx.$queryRaw<Definition[]>`SELECT s.id, s.name, c."requestId", c.name AS child,
      c.definition #>> '{request,method}' AS method, c.definition #>> '{request,url}' AS url
      FROM "Workflow" s JOIN "WorkflowStep" c ON c."workflowId"=s.id JOIN "Project" p ON p.id=s."projectId"
      WHERE p.id=${projectId}::uuid AND p."workspaceId"=${workspaceId}::uuid ORDER BY s.id, c.position LIMIT 1001`,
    tx.regressionBaseline.findMany({ where: { request: scope(workspaceId, projectId) }, select: { id: true, name: true, requestId: true }, take: 1001 }),
    tx.testSchedule.findMany({ where: { workspaceId, projectId }, select: { id: true, name: true, targetId: true }, take: 1001 }),
    tx.ciJob.findMany({ where: { workspaceId, projectId, source: { in: ["CLI", "GITHUB"] } }, select: { id: true, historyId: true, source: true },
      orderBy: { createdAt: "desc" }, take: 100 }),
    tx.testRun.findMany({ where: scope(workspaceId, projectId), select: { name: true, id: true, startedAt: true, kind: true },
      take: 30, orderBy: { startedAt: "desc" } }),
  ]);
  const affected = new Map<string, string>();
  const resources: { id: string; name: string; operation: string; kind: string; direct: boolean }[] = [];
  const matches = requests.slice(0, 5000).flatMap((request) => {
    const link = request.contractLink;
    const direct = link?.contractId === id;
    const inferred = request.method && request.url && !link ? matchOperations(selected.snapshot, request.method, request.url) : [];
    const operation = direct ? link.operation : inferred.length === 1 ? inferred[0].key : "";
    if (operation) {
      affected.set(request.id, operation);
      resources.push({ id: request.id, name: request.name, operation, kind: "Request", direct });
    }
    const auth = request.auth;
    return [{ id: request.id, name: request.name, revision: request.updatedAt.toISOString(), operation, direct,
      auth: !!auth && auth !== "none", observedAt: request.observedAt ?? undefined,
      linkedElsewhere: !!link && !direct }];
  });
  function include(row: { id: string; name: string }, parent: string | null, kind: string) {
    const operation = parent && affected.get(parent);
    if (!operation) return;
    affected.set(row.id, operation);
    resources.push({ ...row, operation, kind, direct: false });
  }
  function definitionImpact(item: Definition, kind: string) {
    const inferred = item.method && item.url ? matchOperations(selected.snapshot, item.method, item.url) : [];
    const operation = item.requestId && affected.get(item.requestId) || (inferred.length === 1 && inferred[0].key);
    if (!operation) return;
    affected.set(item.id, operation);
    resources.push({ id: item.id, name: item.name + " · " + item.child, operation, kind, direct: false });
  }
  for (const suite of suites) definitionImpact(suite, "Suite");
  for (const step of steps) definitionImpact(step, "Workflow");
  for (const item of baselines) include(item, item.requestId, "Regression");
  for (const item of schedules) include(item, item.targetId, "Schedule");
  for (const job of jobs) {
    const check = checks.find((row) => row.runId === job.historyId);
    if (check) resources.push({ id: check.runId, name: job.source === "GITHUB" ? "GitHub Actions" : "CLI", operation: check.operation, kind: "Execution", direct: false });
  }
  return { projectId, workspaceId, contract: { ...contract, updatedAt: contract.updatedAt.toISOString(), reviews: reviewsOf(contract.reviews) }, selected, comparison, counts,
    checks: checks.slice(0, 30), hasMore: checks.length > 30, matches, resources: resources.slice(0, 1000), recent,
    limited: resources.length > 1000 || requests.length > 5000 || [suites, steps, baselines, schedules].some((items) => items.length > 1000) };
}

export type ContractDetail = Awaited<ReturnType<typeof contractDetail>>;
export type ContractCatalog = Awaited<ReturnType<typeof contractCatalog>>;

export async function contractImport(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, data: Record<string, unknown>,
  parsed: Snapshot, provenance: { source: string; revision?: string }) {
  const id = optionalId(data.contract);
  const existing = id ? await find(tx, access.id, projectId, id) : null;
  const previous = existing?.versions[0];
  const prior = previous && await version(tx, id!, existing!.baseline ?? previous.number);
  const changes = prior ? compare(prior.snapshot, parsed) : [];
  if (data.action === "preview") return { snapshot: parsed, changes, from: prior?.number, revision: existing?.updatedAt.toISOString() };
  const label = nameOf(data.label);
  if (existing) {
    requireRevision(data.revision, existing.updatedAt);
    if (existing.versions.length >= 50) throw invalid("This contract has reached its 50-version limit.");
    if (existing.versions.some((item) => item.label.toLowerCase() === label.toLowerCase())) throw invalid("Choose a distinct version label.");
    if (previous && stable((await version(tx, id!, previous.number)).snapshot) === stable(parsed)) throw invalid("The latest version already contains this specification.");
  } else {
    await requireProject(tx, access.id, projectId);
    if (await tx.apiContract.count({ where: scope(access.id, projectId) }) >= 20) throw invalid("This project has reached its 20-contract limit.");
  }
  const contract = existing ?? await tx.apiContract.create({ data: { projectId, name: nameOf(data.name), description: descriptionOf(data.description) }, select: { id: true } });
  const number = (previous?.number ?? 0) + 1;
  const created = await tx.contractVersion.create({ data: { contractId: contract.id, label, number, ...provenance, snapshot: storedJson(parsed, 512 * 1024) },
    select: { id: true } });
  if (existing) await tx.apiContract.update({ where: { id: existing.id, updatedAt: existing.updatedAt }, data: { updatedAt: requireRevision(data.revision, existing.updatedAt) } });
  if (changes.some((item) => item.severity === "Breaking")) await contractAlert(tx, access.id, projectId, contract.id, null,
    "breaking:" + created.id, "breaking", "Breaking contract changes detected", "Review changes in the new contract version before approving a baseline.");
  return { id: contract.id, number };
}

export async function updateContract(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, data: Record<string, unknown>) {
  const id = idOf(data.contract), contract = await find(tx, access.id, projectId, id);
  const updatedAt = requireRevision(data.revision, contract.updatedAt);
  const where = { id, projectId, updatedAt: contract.updatedAt };
  const save = (fields: Parameters<typeof tx.apiContract.update>[0]["data"]) => tx.apiContract.update({ where, data: { ...fields, updatedAt }, select: { id: true } });
  if (data.action === "delete") {
    if (access.role !== "OWNER") throw jsonResponse({ message: "Only owners can delete a contract." }, 403);
    if (data.confirm !== contract.name) throw invalid("Enter the contract name to confirm deletion.");
    await tx.apiContract.delete({ where });
    return { deleted: true };
  }
  if (data.action === "edit") return save({ name: nameOf(data.name), description: descriptionOf(data.description) });
  if (data.action === "policy") {
    if (!contract.baseline) throw invalid("Approve a baseline before enabling validation.");
    if (typeof data.mode !== "string" || !["off", "report", "enforce"].includes(data.mode)
      || typeof data.failViolation !== "boolean" || typeof data.failBreaking !== "boolean") throw invalid("Choose a supported validation policy.");
    return save({ mode: data.mode, failViolation: data.failViolation, failBreaking: data.failBreaking });
  }
  if (data.action === "approve" || data.action === "review") {
    const to = asNumber(data.to), from = asNumber(data.from ?? to);
    const comparison = await contractComparison(tx, access.id, projectId, id, from, to);
    const reviews = reviewsOf(contract.reviews);
    if (data.action === "approve" && comparison.breaking && !comparison.acknowledged) throw invalid("Acknowledge breaking changes before approving this baseline.");
    if (data.action === "approve" && contract.baseline && from !== contract.baseline) throw invalid("Compare the approved baseline with the proposed version first.");
    if (reviews.length >= 250) throw invalid("The review history limit has been reached.");
    return save({ reviews: storedJson([...reviews, { action: data.action, from, to, actor: access.userId, date: new Date().toISOString() }]),
      ...(data.action === "approve" && { baseline: to }) });
  }
  const selected = await version(tx, id, asNumber(data.version));
  if (data.action === "link" || data.action === "unlink") {
    const requestId = idOf(data.requestId);
    const request = await tx.savedRequest.findFirst({ where: { ...scope(access.id, projectId), id: requestId },
      select: { method: true, url: true, contractLink: true } });
    if (!request) throw workspaceNotFound();
    if (data.action === "unlink") await tx.contractLink.delete({ where: { requestId, contractId: id } });
    else {
      const operation = selected.snapshot.operations.find((item) => item.key === data.operation);
      if (!operation || !request.method || !request.url || !matchOperations({ ...selected.snapshot, operations: [operation] }, request.method, request.url).length) {
        throw invalid("Choose an operation matching this saved request.");
      }
      if (request.contractLink) throw invalid("Unlink the existing operation before changing this request.");
      await tx.contractLink.create({ data: { requestId, contractId: id, operation: operation.key } });
    }
    return save({});
  }
  if (data.action === "validate") {
    const runId = idOf(data.run);
    const row = await tx.testRun.findFirst({ where: { ...scope(access.id, projectId), id: runId }, select: {
      status: true, evidence: true, requestId: true, method: true, target: true, kind: true,
      results: { select: { position: true, status: true, details: true }, take: 25 },
    } });
    if (!row) throw workspaceNotFound();
    const evidence = row.evidence as HistoryDetail["evidence"];
    const captures = row.results.length ? row.results.filter((item) => !["SKIPPED", "CANCELLED"].includes(item.status)).map((entry) => {
      const detail = entry.details as HistoryDetail["results"][number]["details"];
      return { position: entry.position, request: detail.request, response: detail.response, error: entry.status === "ERROR" };
    }) : [{ position: -1, request: evidence?.request, response: evidence?.response ?? (evidence?.execution?.kind === "response" ? evidence.execution : undefined), error: row.status === "ERROR" }];
    const link = row.requestId ? await tx.contractLink.findFirst({ where: { contractId: id, requestId: row.requestId, request: scope(access.id, projectId) } }) : null;
    const findings = assess([{ id: selected.id, contractId: id, snapshot: selected.snapshot, enforce: false, gate: false,
      linked: row.kind === "WORKFLOW" ? undefined : link?.operation }], captures);
    if (!findings.length) throw invalid("No matching captured operation. Check the route and retained evidence.");
    const prior = await tx.contractCheck.findMany({ where: { versionId: selected.id, runId }, select: { position: true } });
    await retainChecks(tx, access.id, projectId, runId, findings.filter((item) => !prior.some((old) => old.position === item.position)));
    return { findings };
  }
  throw invalid("Choose a supported contract action.");
}
