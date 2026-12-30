/** Purpose: Shares history filters and response contracts between the Workbench and workspace APIs. */

import type { HttpRequest } from "@/engine/types/request.types";
import type { RequestExecutionResult, HttpResponse } from "@/engine/types/response.types";
import type { AssertionResult } from "@/engine/types/assertion.types";
import { idOf, optionalId, WorkspaceInputError } from "./workspace-data";

export const historyProjectHeader = "x-studio-history-project";
export const historyRequestHeader = "x-studio-history-request";
export const executionHeader = "x-studio-execution";
export const historyPageSize = 30;
export const historyKinds = { REQUEST: "API request", SUITE: "Test suite", CASE: "Test case", ASSERTION: "Response assertions", WORKFLOW: "Workflow", REGRESSION: "Regression" } as const;
export const historyOutcomes = { PASS: "Passed", FAIL: "Failed", ERROR: "Error", CANCELLED: "Cancelled", SKIPPED: "Skipped" } as const;
export const historySources = { LOCAL: "Local Agent", WEB: "Manual", SCHEDULED: "Scheduled", MONITORING: "Monitoring", CLI: "CLI", GITHUB: "GitHub Actions" } as const;
export type HistorySource = keyof typeof historySources;
export function historySource(value?: string) { return historySources[value as HistorySource] ?? historySources.WEB; }
export type HistoryKind = keyof typeof historyKinds;
export type HistoryOutcome = keyof typeof historyOutcomes;
export const historySorts = ["newest", "oldest", "slowest", "fastest"] as const;
type HistorySort = (typeof historySorts)[number];

function member<T extends string>(value: string | null, options: readonly T[]) {
  if (!value) return undefined;
  const selected = options.find((item) => item === value);
  if (!selected) throw new WorkspaceInputError("Choose a supported history filter or sort order.");
  return selected;
}

export function historyTime(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) throw new WorkspaceInputError("Use an ISO timestamp for the date range.");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) throw new WorkspaceInputError("Enter a valid date range.");
  return date;
}

export function historyFilters(params: URLSearchParams) {
  const search = (params.get("q") ?? "").trim();
  if (search.length > 100 || [...search].some((character) => character.charCodeAt(0) < 32)) throw new WorkspaceInputError("Use at most 100 search characters.");
  const environment = params.get("environment");
  const from = params.get("from");
  const to = params.get("to");
  const range = { from: from ? historyTime(from) : undefined, to: to ? historyTime(to) : undefined };
  if (range.from && range.to && range.from >= range.to) throw new WorkspaceInputError("The end date must follow the start date.");
  const page = Number(params.get("page") ?? "1");
  if (!Number.isInteger(page) || page < 1 || page > 1000) throw new WorkspaceInputError("Choose a page from 1 to 1000.");
  return { search, projectId: optionalId(params.get("project")), environment: environment === "none" ? "none" : optionalId(environment),
    kind: member(params.get("kind"), Object.keys(historyKinds) as HistoryKind[]),
    status: member(params.get("status"), Object.keys(historyOutcomes) as HistoryOutcome[]), source: member(params.get("source"), Object.keys(historySources) as HistorySource[]),
    sort: member(params.get("sort"), historySorts) ?? "newest" as HistorySort, page, ...range };
}

export function historyDeletionIds(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 100) throw new WorkspaceInputError("Select between 1 and 100 executions.");
  return [...new Set(value.map(idOf))];
}

export type HistoryFilters = ReturnType<typeof historyFilters>;
export type HistoryItem = {
  id: string; projectId: string; project: string; kind: HistoryKind; status: HistoryOutcome; name: string;
  startedAt: string; durationMs: number; method: string | null; target: string | null; httpStatus: number | null;
  environment: string | null; caseCount: number | null; assertionCount: number | null; assertionsPassed: number | null;
  canReplay?: boolean; definitionKind?: "request" | "suite" | "workflow" | "baseline";
  source?: string; localDeviceName?: string | null;
};
export type HistoryLink = { id: string; name: string; revision: string };
export type HistoryDetail = HistoryItem & {
  actor: string | null; configurationDigest: string | null; definitionRevision: string | null; environmentRevision: string | null;
  parentRunId: string | null; request: HistoryLink | null; suite: HistoryLink | null; workflow: HistoryLink | null; baseline: HistoryLink | null;
  replayUnavailable: string | null; canReplay: boolean;
  ciMetadata?: { repository?: string; branch?: string; commit?: string; runId?: string; attempt?: string; scheduleId?: string;
    scheduleName?: string; intendedAt?: string; trigger?: string; targetRevision?: string } | null;
  evidence?: { request?: HttpRequest; response?: HttpResponse; execution?: RequestExecutionResult; baseline?: HttpResponse;
    result?: { status: string; differences: { path: string; category: string; severity: string; previous?: unknown; current?: unknown }[] };
    omitted?: boolean; privateLocal?: boolean };
  results: { id: string; position: number; name: string; status: HistoryOutcome; durationMs: number; httpStatus: number | null;
    details: { request?: HttpRequest; response?: HttpResponse; assertions?: AssertionResult[]; assertionResults?: AssertionResult[];
      message?: string; omitted?: boolean; error?: { messages: string[] }; variables?: { name: string; path: string; value: unknown }[] } }[];
};

export type HistoryPage = { items: HistoryItem[]; page: number; hasMore: boolean; cutoff: string;
  environments: { id: string; name: string }[] };

export type AnalyticsGroup = { label: string; count: number; failed: number; duration: number | null; median: number | null; p95: number | null; regressions: number;
  passed: number; errors: number; cancelled: number; skipped: number };
export type AnalyticsData = {
  total: number; passed: number; failed: number; errors: number; cancelled: number; skipped: number;
  average: number | null; median: number | null; p95: number | null; successRate: number | null;
  testCases: number; assertions: number; assertionsPassed: number; assertionPassRate: number | null; regressions: number;
  activity: AnalyticsGroup[]; httpStatuses: { status: number; count: number }[];
  slowest: { label: string; count: number; duration: number | null }[];
  failing: { label: string; count: number; failed: number }[];
};
