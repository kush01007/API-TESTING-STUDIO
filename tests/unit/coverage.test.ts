/** Purpose: Checks endpoint inventory, execution attribution, failure grouping and scoped authorization. */

import { expect, test, vi } from "vitest";
import { calculateCoverage, coverageSummary, endpointKey, type Definition, type Observation, type Registration } from "@/engine/coverage/coverage";
import { diagnose, failureGroups, type FailureEvidence, type Sample } from "@/engine/coverage/diagnosis";
import { coverageDashboard, runDiagnosis } from "@/services/coverage";
import { coverageProposal } from "@/services/coverage-proposal";
import { compareSource, recordSourceChanges } from "@/services/source-discovery";
import { discover } from "@/engine/discovery/source";
import type { WorkspaceAccess, WorkspaceTransaction } from "@/services/workspace-access";

vi.mock("server-only", () => ({}));

const projectId = "00000000-0000-4000-8000-000000000001";
const workspaceId = "00000000-0000-4000-8000-000000000002";
const revision = "2026-01-01T00:00:00.000Z";
const request: Registration = { id: "r", name: "Users", revision, method: "GET", url: "{{baseUrl}}/users/{id}" };
const suite: Definition = { id: "s", name: "Suite", requestId: "r", revision, cases: [
  { name: "Valid request", request: { method: "GET", url: "https://example.test/users/4" }, assertions: [{ type: "status", expected: 200 }] },
] };
const run: Observation = { id: "run", name: "Valid request", revision, date: revision, day: "2026-01-01", status: "PASS", kind: "SUITE",
  source: "WEB", environment: null, url: "https://example.test/users/4", method: "GET", requestId: "r", definitionId: "s", position: 0, http: 200, assertions: 1 };

test("normalizes template segments and environment origins without guessing numeric IDs", () => {
  for (const path of ["https://example.test/users/:userId?expand=1", "{{host}}/users/{id}/", "/users/{{id}}", "/users/[id]"]) {
    expect(endpointKey("get", path)).toBe("GET /users/{}");
  }
  expect(endpointKey("GET", "https://example.test/users/4")).toBe("GET /users/4");
  expect(endpointKey("POST", "/Users/:id")).toBe("POST /Users/{}");
  expect(endpointKey("GET", "incomplete")).toBe("");
});

test("counts each route once across requests and suites, and only counts tests against the inventory", () => {
  const { endpoints, unknown, unmatched } = calculateCoverage([request, { ...request, id: "copy", url: "https://example.test/users/:key" },
    { ...request, id: "unknown", url: "" }], [suite, { ...suite, id: "s2" }], [run, { ...run, url: "/outside" }]);
  expect(coverageSummary(endpoints)).toMatchObject({ total: 1, tested: 1, executed: 1, passed: 1, asserted: 1, notRun: 1, covered: 1 });
  expect(endpoints[0].status).toBe("Partial");
  expect(unknown).toBe(1);
  expect(unmatched).toBe(1);
});

test("excludes monitoring, sends and non-test outcomes and does not confuse failed coverage with success", () => {
  const observations = ["CANCELLED", "SKIPPED", "ERROR"].map((status) => ({ ...run, status }));
  observations.push({ ...run, source: "MONITORING" }, { ...run, kind: "REQUEST", assertions: 0 });
  const { endpoints } = calculateCoverage([request], [suite], observations);
  expect(endpoints[0]).toMatchObject({ observed: false, successful: false, checked: true, status: "Not run" });
  const result = calculateCoverage([request], [suite], [{ ...run, status: "FAIL", http: 500 }]);
  expect(result.endpoints[0]).toMatchObject({ observed: true, successful: false });
});

test("source changes and earlier suite revisions do not count as current evidence", () => {
  const changed: Registration = { ...request, contract: { kind: "Discovered", change: "Modified", observedAt: "2026-02-01",
    fields: [{ name: "quantity", type: "number", required: true, min: 1 }], auth: true } };
  const { endpoints } = calculateCoverage([changed], [suite], [{ ...run, revision: "old" }]);
  expect(endpoints[0]).toMatchObject({ status: "Stale", notRun: 1 });
  expect(endpoints[0].gaps.map((item) => item.label)).toEqual(expect.arrayContaining(["Missing required field: quantity", "Below minimum: quantity", "Authentication"]));
  expect(calculateCoverage([{ ...changed, contract: { kind: "Discovered", change: "Missing from scan" } }], [suite], [run]).endpoints[0].stale).toBe(false);
});

test("a single case run uses the retained case identifier and never borrows the first case's coverage", () => {
  const cases = [{ ...suite.cases[0], id: "first", retained: false }, { ...suite.cases[0], id: "second", retained: true }];
  const { endpoints } = calculateCoverage([request], [{ ...suite, cases }], [{ ...run, kind: "CASE", testId: "second" }]);
  expect(endpoints[0].cases.map((item) => item.ran)).toEqual([false, true]);
  expect(endpoints[0].neverRun).toBe(1);
});

test("a reviewed changed source updates metadata only and the same comparison cannot be forged", async () => {
  const scan = { ...discover([{ path: "api.ts", text: "const app = express(); app.get('/users', (req,res) => res.status(201).json({}));" }]), source: "Users", revision: undefined };
  const discovery = { source: "Users", key: "GET /users", hash: "old" };
  const row = { id: request.id, name: request.name, config: { discovery, bodyText: "manual edit" }, updatedAt: new Date(revision) };
  const update = vi.fn();
  const tx = { $queryRaw: async () => [{ ...row, config: { discovery } }], savedRequest: { findMany: async () => [row], update }, testSuite: { findMany: async () => [] } } as unknown as WorkspaceTransaction;
  const access = { id: workspaceId } as WorkspaceAccess;
  const changes = compareSource(scan.endpoints, [{ ...discovery, id: row.id, name: row.name, suites: [] }]);
  await expect(recordSourceChanges(tx, access, projectId, scan, [])).rejects.toThrow("comparison changed");
  expect(update).not.toHaveBeenCalled();
  await recordSourceChanges(tx, access, projectId, scan, changes);
  expect(update.mock.calls[0][0].data.config).toMatchObject({ bodyText: "manual edit", discovery: { hash: "old", observation: { change: "Modified" } } });
});

test("preview uses only selected constraints, does not persist and cannot accept an outdated request revision", async () => {
  const row = { id: request.id, method: "POST", url: "https://example.test/users", timeoutMs: 10000, updatedAt: new Date(revision),
    config: { headers: [], queries: [], auth: { type: "none" }, body: { quantity: 2 },
      inventory: { kind: "OpenAPI", fields: [{ name: "quantity", type: "number", required: true, min: 1 }] } } };
  const tx = { savedRequest: { findFirst: async () => row }, testSuite: { findMany: async () => [] } } as unknown as WorkspaceTransaction;
  const access = { id: workspaceId } as WorkspaceAccess;
  const input = { projectId, requestId: projectId, revision, action: "preview", success: 201, invalid: 422, gaps: ["Missing required field: quantity"] };
  const result = await coverageProposal(tx, access, input);
  expect(result).toMatchObject({ cases: [{ name: "Missing required field: quantity", assertions: [{ expected: 422 }] }] });
  await expect(coverageProposal(tx, access, { ...input, revision: "old" })).rejects.toMatchObject({ status: 409 });
});

test.each([
  [{ http: 401 }, "Access denied"], [{ http: 429 }, "Rate limited"], [{ http: 503 }, "Server error"],
  [{ regression: true }, "Regression mismatch"], [{ message: "Missing variable" }, "Variable resolution"],
  [{ kind: "WORKFLOW", message: "Extraction failed" }, "Workflow dependency"],
  [{ error: { kind: "timeout" } }, "Timeout"], [{ error: { kind: "invalid-test" } }, "Request validation"],
  [{ error: { messages: ["DNS failure"] } }, "DNS failure"], [{ error: { messages: ["TLS failure"] } }, "TLS failure"],
  [{ error: { messages: ["Connection failed"] } }, "Connection failure"], [{}, "Unknown cause"],
] as [Partial<FailureEvidence>, string][])("classifies %j conservatively", (evidence, category) => {
  expect(diagnose({ kind: "CASE", http: null, ...evidence }).category).toBe(category);
});

test("retains assertion comparisons without assuming an exact cause", () => {
  const result = diagnose({ kind: "CASE", http: 200, assertions: [{ type: "body", path: ["count"], message: "Different", passed: false, expected: 5, actual: 4 }] });
  expect(result).toMatchObject({ category: "Assertion mismatch", expected: 5, actual: 4, path: "count" });
});

test("intermittency requires six comparable observations with alternating outcomes and repeat failures", () => {
  const rows: Sample[] = Array.from({ length: 6 }, (_, index) => ({
    id: "run-" + index, date: String(6 - index), name: "case", position: 0, endpoint: "GET /users", source: "WEB",
    scope: "suite", condition: "env1-rev1", environment: "env1", status: index % 2 ? "PASS" : "FAIL", http: index % 2 ? 200 : 500,
    diagnosis: index % 2 ? undefined : diagnose({ kind: "CASE", http: 500 }),
  }));
  expect(failureGroups(rows)[0]).toMatchObject({ intermittent: true, count: 3, first: "2", prior: { id: "run-1" } });
  expect(failureGroups(rows.slice(0, 5))[0].intermittent).toBe(false);
  expect(failureGroups(rows.map((row, i) => ({ ...row, condition: i === 0 ? "different" : row.condition })))[0].intermittent).toBe(false);
  expect(failureGroups(rows.map((row) => ({ ...row, condition: null })))).toHaveLength(3);
  expect(failureGroups(rows.map((row) => row.status === "PASS" ? row : { ...row, diagnosis: diagnose({ kind: "CASE", http: 429 }) }))[0].intermittent).toBe(false);
});

test("rejects foreign projects, runs and requests before retrieving evidence or writing suites", async () => {
  const findFirst = vi.fn().mockResolvedValue(null);
  const tx = { project: { findFirst }, testRun: { findFirst }, savedRequest: { findFirst } } as unknown as WorkspaceTransaction;
  const scope = { projectId, from: new Date(), to: new Date(), timeZone: "UTC", environment: null };
  await expect(coverageDashboard(tx, workspaceId, scope)).rejects.toMatchObject({ status: 404 });
  await expect(runDiagnosis(tx, workspaceId, projectId, projectId)).rejects.toMatchObject({ status: 404 });
  await expect(coverageProposal(tx, { id: workspaceId } as WorkspaceAccess, { projectId, requestId: projectId })).rejects.toMatchObject({ status: 404 });
  expect(findFirst.mock.calls.map(([query]) => query.where)).toEqual([
    { id: projectId, workspaceId }, { id: projectId, projectId, project: { workspaceId } }, { id: projectId, projectId, project: { workspaceId } },
  ]);
});
