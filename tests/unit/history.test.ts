/** Purpose: Checks date handling, scope predicates, and historical replay safety. */

import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { historyDeletionIds, historyFilters, historyTime } from "../../src/features/workspace/history-data";
import { calendarBoundary, calendarRange } from "../../src/features/workspace/history-dates";
import { analyticsHistoryFilters, historyFilterQuery } from "../../src/features/workspace/history-navigation";
import { historyStatus } from "../../src/services/execution-history";
import { historyWhere } from "../../src/services/history-query";
import { analyticsScope, executionAnalytics } from "../../src/services/execution-analytics";
import { historicalRequest } from "../../src/services/history-replay";

const workspaceId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000002";
const url = "http://127.0.0.1:4000/api/products";

test("chart links preserve project, outcome and inclusive local dates at DST boundaries", () => {
  vi.stubEnv("TZ", "America/New_York");
  try {
    const range = { start: "2026-10-26", end: "2026-11-01" };
    const daily = historyFilters(new URLSearchParams(historyFilterQuery(analyticsHistoryFilters(projectId, range, "FAIL", "2026-11-01"))));
    expect(daily).toMatchObject({ projectId, status: "FAIL", page: 1,
      from: new Date("2026-11-01T04:00:00.000Z"), to: new Date("2026-11-02T05:00:00.000Z") });
    const outcome = historyFilters(new URLSearchParams(historyFilterQuery(analyticsHistoryFilters(projectId, range, "SKIPPED"))));
    expect(outcome).toMatchObject({ status: "SKIPPED", from: new Date("2026-10-26T04:00:00.000Z"), to: daily.to });
  } finally { vi.unstubAllEnvs(); }
});

test("history filters keep tenant scope, sort and literal search and reject unsupported filter values", () => {
  const filters = historyFilters(new URLSearchParams({ project: projectId, q: "name%_suffix", environment: "none", kind: "CASE", status: "FAIL", sort: "slowest", page: "2" }));
  expect(historyWhere(workspaceId, filters)).toMatchObject({ projectId, project: { workspaceId }, kind: "CASE", status: "FAIL", environmentId: null, environmentName: null,
    OR: expect.arrayContaining([{ name: { contains: "name\\%\\_suffix", mode: "insensitive" } }]) });
  expect(filters).toMatchObject({ page: 2, sort: "slowest" });
  expect(() => historyFilters(new URLSearchParams({ kind: "all" }))).toThrow();
  expect(() => historyFilters(new URLSearchParams({ page: "1001" }))).toThrow();
  expect(() => historyFilters(new URLSearchParams({ q: "x".repeat(101) }))).toThrow();
});

test("deletion IDs are bounded, validated and deduplicated", () => {
  expect(historyDeletionIds([projectId, projectId])).toEqual([projectId]);
  expect(() => historyDeletionIds([])).toThrow();
  expect(() => historyDeletionIds(["arbitrary"])).toThrow();
  expect(() => historyDeletionIds(Array.from({ length: 101 }, () => projectId))).toThrow();
});

test("local date boundaries retain the extra hour when daylight saving time ends", () => {
  vi.stubEnv("TZ", "America/New_York");
  expect(calendarBoundary("2026-11-01")).toBe("2026-11-01T04:00:00.000Z");
  expect(calendarBoundary("2026-11-01", true)).toBe("2026-11-02T05:00:00.000Z");
  expect(calendarRange(7, new Date("2026-11-01T04:30:00.000Z"))).toEqual({ start: "2026-10-26", end: "2026-11-01" });
  expect(() => calendarBoundary("2026-02-30")).toThrow();
  expect(() => historyTime("2026-02-30T00:00:00.000Z")).toThrow();
});

test("analytics uses the scoped aggregate to distinguish an empty project from denied access", async () => {
  const scope = analyticsScope(new URLSearchParams({ project: projectId, from: "2026-01-01T00:00:00.000Z", to: "2026-01-02T00:00:00.000Z" }));
  const $queryRaw = vi.fn().mockResolvedValueOnce([{ metrics: { total: 0 } }]).mockResolvedValueOnce([]);
  const tx = { $queryRaw } as unknown as Parameters<typeof executionAnalytics>[0];
  await expect(executionAnalytics(tx, projectId, scope)).resolves.toEqual({ total: 0 });
  await expect(executionAnalytics(tx, projectId, scope)).rejects.toMatchObject({ status: 404 });
  expect($queryRaw).toHaveBeenCalledTimes(2);
});

test("analytics accepts a project-bound interval and checks its time zone and length", () => {
  const query = new URLSearchParams({ project: projectId, from: "2026-11-01T04:00:00.000Z", to: "2026-11-02T05:00:00.000Z", timezone: "America/New_York" });
  expect(analyticsScope(query)).toMatchObject({ projectId, timeZone: "America/New_York" });
  query.set("timezone", "Nowhere");
  expect(() => analyticsScope(query)).toThrow("time zone");
  query.set("timezone", "UTC");
  query.set("to", "2028-11-02T05:00:00.000Z");
  expect(() => analyticsScope(query)).toThrow("range");
});

test("manual outcomes distinguish HTTP failure, unsupported configuration and cancellation", () => {
  const response = { kind: "response" as const, headers: [], body: "", durationMs: 1 };
  expect(historyStatus({ ...response, statusCode: 204 })).toBe("PASS");
  expect(historyStatus({ ...response, statusCode: 302 })).toBe("FAIL");
  expect(historyStatus({ kind: "timeout", message: "Time limit", durationMs: 1 })).toBe("ERROR");
  expect(historyStatus({ kind: "cancelled", message: "Cancelled", durationMs: 1 })).toBe("CANCELLED");
});

test("replay preserves authored references while blocking literal credentials, secret aliases and uploads", () => {
  const authored = { method: "GET", url, auth: { type: "bearer" as const, token: "{{apiToken}}" } };
  const resolved = { ...authored, auth: { ...authored.auth, token: "synthetic-secret-value" } };
  const safe = historicalRequest("request", authored, resolved, [resolved.auth.token]);
  expect(safe).toMatchObject({ plan: { type: "request", body: { auth: authored.auth } } });
  expect(JSON.stringify(safe)).not.toContain(resolved.auth.token);
  expect(historicalRequest("request", resolved, resolved, [])).toHaveProperty("reason");
  expect(historicalRequest("request", { ...authored, headers: { "x-note": resolved.auth.token } }, resolved, [resolved.auth.token])).toHaveProperty("reason");
  expect(historicalRequest("request", authored, { ...resolved, payload: { kind: "binary", file: { name: "fixture.dat", mediaType: "application/octet-stream", base64: "YQ==" } } }, []))
    .toHaveProperty("reason", expect.stringContaining("reselect"));
});
