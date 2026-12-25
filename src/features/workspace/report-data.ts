/** Purpose: Shares export choices and bounded request contracts with the Workbench. */

import { historyTime, type AnalyticsData, type HistoryKind, type HistoryOutcome } from "./history-data";
import { idOf, object, optionalId, WorkspaceInputError } from "./workspace-data";
import type { JsonValue } from "@/engine/types/request.types";

export const reportFormats = { pdf: "PDF report", csv: "CSV spreadsheet", json: "JSON data", junit: "JUnit report" } as const;
export const reportDatasets = {
  executions: "Execution summaries", tests: "Test results and assertions", steps: "Workflow steps", differences: "Regression differences",
  summary: "Analytics summary", daily: "Daily activity and latency", http: "HTTP status distribution", slow: "Slowest repeat endpoints", failures: "Frequently failing definitions",
} as const;
export const reportSections = { summary: "Execution summary", results: "Test and assertion results", steps: "Workflow step results",
  differences: "Regression differences", performance: "Performance metrics", evidence: "Request and response evidence" } as const;
export type ReportFormat = keyof typeof reportFormats;
export type ReportDataset = keyof typeof reportDatasets;
export type ReportSection = keyof typeof reportSections;
export const reportLimit = 100;
export const reportJUnitKinds: readonly HistoryKind[] = ["SUITE", "CASE", "ASSERTION"];
export type ReportScope =
  | { mode: "current"; ids: string[]; projectId?: string | null; casePosition?: number }
  | { mode: "selected"; ids: string[]; projectId?: string | null }
  | { mode: "filtered"; query: string; cutoff: string }
  | { mode: "analytics"; query: string };
export type ReportOptions = { format: ReportFormat; scope: ReportScope; sections: ReportSection[]; dataset?: ReportDataset };
export type ReportEvidence = { request: JsonValue; response: JsonValue; baseline?: JsonValue };
export type ReportAssertion = { type: string; path: string | null; passed: boolean; expected: JsonValue; actual: JsonValue; message: string };
export type ReportResult = { position: number; name: string; method: string | null; endpoint: string | null; status: HistoryOutcome;
  durationMs: number | null; httpStatus: number | null; assertions: ReportAssertion[]; message: string | null; capture: string;
  extractedVariables?: number; evidence?: ReportEvidence };
export type ReportRun = { name: string; project: string; environment: string | null; kind: HistoryKind; status: HistoryOutcome;
  source?: string; schedule?: { id: string | null; name: string | null; intendedAt: string | null; targetRevision: string | null };
  startedAt: string; finishedAt: string | null; durationMs: number | null; responseMs: number | null; method: string | null; endpoint: string | null;
  httpStatus: number | null; definitionRevision: string | null; environmentRevision: string | null;
  definitionState: "available" | "deleted-or-unlinked" | "unavailable";
  caseCount: number | null; assertionCount: number | null; assertionsPassed: number | null; capture: string; message?: string | null;
  results?: ReportResult[]; evidence?: ReportEvidence;
  regression?: { status: string | null; baselineHttpStatus: number | null; observedHttpStatus: number | null;
    baselineResponseMs: number | null; observedResponseMs: number | null;
    differences: { path: string; category: string; severity: string; previous?: JsonValue; current?: JsonValue }[] } };
export type ReportData = { schemaVersion: 1; generatedAt: string } & (
  { type: "executions"; scope: string; cutoff: string | null; filters: Record<string, string> | null; runs: ReportRun[] }
  | { type: "analytics"; project: string; from: string; toExclusive: string; timeZone: string; metrics: AnalyticsData }
);

export function reportOptions(value: unknown): ReportOptions {
  const { format, scope, sections, dataset } = object(value);
  if (typeof format !== "string" || !Object.hasOwn(reportFormats, format)) throw new WorkspaceInputError("Choose a supported report format.");
  const input = object(scope);
  let selected: ReportScope;
  if (input.mode === "analytics" || input.mode === "filtered") {
    if (typeof input.query !== "string" || input.query.length > 2048) throw new WorkspaceInputError("Refresh the filters and try again.");
    const query = new URLSearchParams(input.query);
    const allowed = input.mode === "analytics" ? ["project", "from", "to", "timezone"] : ["project", "kind", "status", "environment", "from", "to", "q", "sort"];
    if ([...query.keys()].some((key) => !allowed.includes(key) || query.getAll(key).length !== 1)) throw new WorkspaceInputError("The report contains an unsupported filter.");
    if (input.mode === "filtered") {
      if (typeof input.cutoff !== "string" || +historyTime(input.cutoff) > Date.now()) throw new WorkspaceInputError("Refresh History to start a new export.");
      selected = { mode: input.mode, query: input.query, cutoff: input.cutoff };
    } else selected = { mode: input.mode, query: input.query };
  } else if (input.mode === "current" || input.mode === "selected") {
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > (input.mode === "current" ? 1 : reportLimit)) {
      throw new WorkspaceInputError("Choose between 1 and 100 retained executions.");
    }
    const ids = input.ids.map(idOf);
    if (new Set(ids).size !== ids.length) throw new WorkspaceInputError("Select each execution only once.");
    const position = input.casePosition;
    if (position !== undefined && (input.mode !== "current" || typeof position !== "number" || !Number.isInteger(position) || position < 1 || position > 1200)) {
      throw new WorkspaceInputError("Choose a valid retained test case.");
    }
    selected = { mode: input.mode, ids, projectId: optionalId(input.projectId), ...(typeof position === "number" && { casePosition: position }) };
  } else throw new WorkspaceInputError("Choose a valid report scope.");
  if (format === "junit" && selected.mode === "analytics") throw new WorkspaceInputError("JUnit requires automated test results.");
  if (!Array.isArray(sections) || sections.some((key) => typeof key !== "string" || !Object.hasOwn(reportSections, key)) ||
      sections.length > Object.keys(reportSections).length || new Set(sections).size !== sections.length) {
    throw new WorkspaceInputError("Choose valid report contents.");
  }
  if (format === "csv") {
    const allowed = selected.mode === "analytics" ? ["summary", "daily", "http", "slow", "failures"] : ["executions", "tests", "steps", "differences"];
    if (typeof dataset !== "string" || !allowed.includes(dataset)) throw new WorkspaceInputError("Choose a CSV dataset for this scope.");
  }
  return { format: format as ReportFormat, scope: selected, sections: format === "pdf" || format === "json" ? sections as ReportSection[] : [],
    dataset: format === "csv" ? dataset as ReportDataset : undefined };
}
