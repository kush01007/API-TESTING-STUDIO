/** Purpose: Matches redacted execution evidence to approved schemas and persists bounded contract findings. */

import "server-only";
import { matchOperations, type Operation, type Snapshot, type Validation } from "@/engine/contracts/model";
import { validateOperation } from "@/engine/contracts/validation";
import type { HttpRequest } from "@/engine/types/request.types";
import type { HttpResponse } from "@/engine/types/response.types";
import type { RunEvidence } from "./execution-history";
import type { WorkspaceTransaction } from "./workspace-access";
import { storedJson } from "./automation.service";
import { reportObject } from "./report-sanitization";

type Candidate = { id: string; contractId: string; snapshot: Snapshot; enforce: boolean; gate: boolean; linked?: string };
type Captured = { position: number; request?: HttpRequest; response?: HttpResponse; error: boolean };
export type Finding = Validation & { versionId: string; position: number; enforce: boolean; gate: boolean };

export function assess(candidates: Candidate[], evidence: Captured[]): Finding[] {
  const findings: Finding[] = [];
  for (const item of evidence) {
    const matches: { candidate: Candidate; operation: Operation }[] = [];
    const linked = candidates.find((entry) => entry.linked);
    for (const candidate of linked ? [linked] : candidates) {
      const operations = candidate.linked ? candidate.snapshot.operations.filter((op) => op.key === candidate.linked)
        : item.request?.method && item.request.url ? matchOperations(candidate.snapshot, item.request.method, item.request.url) : [];
      for (const operation of operations) matches.push({ candidate, operation });
    }
    if (!matches.length && linked) {
      findings.push({ versionId: linked.id, operation: linked.linked!, position: item.position, enforce: linked.enforce, gate: linked.gate,
        status: "Unsupported", issues: [{ status: "Unsupported", path: "operation", rule: "link", message: "The approved version no longer contains the linked operation." }] });
      continue;
    }
    for (const { candidate, operation } of matches) {
      const finding: Validation = matches.length === 1 ? validateOperation(candidate.snapshot.dialect, operation, item.request, item.response, item.error)
        : { operation: operation.key, status: "Insufficient evidence", issues: [{ status: "Insufficient evidence", path: "operation",
          rule: "ambiguous", message: "Several operations match. Link this saved request to one operation." }] };
      if (findings.some((row) => row.position === item.position && row.versionId === candidate.id)) continue;
      findings.push({ ...finding, versionId: candidate.id, position: item.position, enforce: candidate.enforce, gate: candidate.gate });
    }
  }
  return findings;
}

export function captureRun(run: RunEvidence): Captured[] {
  if (run.cases?.length) return run.cases.filter((item) => !["SKIPPED", "CANCELLED"].includes(item.status)).map((item) => ({
    position: item.position, request: reportObject(item.details).request as HttpRequest | undefined,
    response: item.response ?? undefined, error: item.status === "ERROR",
  }));
  return [{ position: -1, request: run.request, response: run.response, error: run.status === "ERROR" }];
}

export async function validateRun(tx: WorkspaceTransaction, workspaceId: string, projectId: string, requestId: string | undefined,
  run: RunEvidence, source?: string, force = false) {
  if (run.status === "CANCELLED" || run.status === "SKIPPED" || source === "MONITORING") return [];
  const contracts = await tx.apiContract.findMany({ where: { projectId, project: { workspaceId }, baseline: { not: null } },
    select: { id: true, baseline: true, failViolation: true, mode: true,
      links: { where: { requestId: requestId ?? "00000000-0000-0000-0000-000000000000", request: { projectId } }, select: { operation: true } } },
    take: 20 });
  const ci = source === "CLI" || source === "GITHUB";
  const enabled = contracts.filter((item) => force || item.mode !== "off" || ci && item.failViolation);
  if (!enabled.length) return [];
  const versions = await tx.contractVersion.findMany({ where: { OR: enabled.map((row) => ({ contractId: row.id, number: row.baseline! })) },
    select: { id: true, contractId: true, snapshot: true } });
  const candidates = versions.map((version) => {
    const contract = contracts.find((item) => item.id === version.contractId)!;
    return { ...version, snapshot: version.snapshot as unknown as Snapshot, linked: contract.links[0]?.operation,
      enforce: contract.mode === "enforce", gate: contract.failViolation || force };
  });
  const captures = captureRun(run);
  const unlinked = candidates.map((item) => ({ ...item, linked: undefined }));
  if (run.kind === "WORKFLOW") return assess(unlinked, captures);
  const direct = contracts.find((item) => item.links.length);
  if (direct && !enabled.includes(direct)) return [];
  if (run.kind !== "SUITE" || !direct) return assess(candidates, captures);
  // A suite may contain cases for more than one route. A suite-level link only applies to matching cases.
  const linked = candidates.find((item) => item.linked);
  const operation = linked?.snapshot.operations.find((item) => item.key === linked.linked);
  if (!operation) return assess(candidates, captures);
  return captures.flatMap((item) => assess(!item.request || matchOperations({ ...linked!.snapshot, operations: [operation] },
    item.request.method, item.request.url).length ? candidates : unlinked, [item]));
}

export async function contractAlert(tx: WorkspaceTransaction, workspaceId: string, projectId: string, resource: string,
  runId: string | null, key: string, kind: "contract" | "breaking", title: string, description: string) {
  await tx.$queryRaw`SELECT studio_alert(${workspaceId}::uuid, ${projectId}::uuid, ${resource}::uuid, ${runId}::uuid,
    ${key}, ${kind}, 'warning', ${title}, ${description})`;
}

export async function retainChecks(tx: WorkspaceTransaction, workspaceId: string, projectId: string, runId: string, findings: Finding[], source?: string) {
  if (!findings.length) return;
  await tx.contractCheck.createMany({ data: findings.map((item) => ({
    runId, versionId: item.versionId, position: item.position, operation: item.operation, status: item.status,
    issues: storedJson(item.issues, 32 * 1024),
  })) });
  const violations = findings.filter((item) => item.status === "Violation");
  if (violations.length) await contractAlert(tx, workspaceId, projectId, violations[0].versionId, runId, "contract:" + runId, "contract",
    source === "SCHEDULED" ? "Scheduled contract validation failed" : "Contract violation detected",
    violations.length + " operation checks violated a contract. Review the execution in History.");
}

export function effectiveOutcome(status: string, checks: Finding[], source?: string) {
  const ci = source === "GITHUB" || source === "CLI";
  const failed = checks.some((item) => item.status === "Violation" && (item.enforce || ci && item.gate));
  return status === "PASS" && failed ? "FAIL" : status;
}
