/** Purpose: Serializes the shared report model for spreadsheets and automated test consumers. */

import { historyKinds, historyOutcomes } from "@/features/workspace/history-data";
import type { ReportData, ReportDataset, ReportFormat, ReportResult } from "@/features/workspace/report-data";

export type ReportCell = string | number | boolean | null | undefined;
export type ReportTable = { columns: string[]; rows: readonly (readonly ReportCell[])[] };
const table = <const T extends readonly string[]>(columns: T, rows: Array<{ [K in keyof T]: ReportCell }>): ReportTable => ({ columns: [...columns], rows });

function csvCell(value: ReportCell) {
  if (value == null) return "";
  if (typeof value !== "string") return String(value);
  const protectedValue = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + protectedValue.replaceAll('"', '""') + '"';
}

export function serializeCsv({ columns, rows }: ReportTable) {
  return "\uFEFF" + [columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function reportTable(report: ReportData, dataset: ReportDataset): ReportTable {
  if (report.type === "analytics") {
    const { metrics: m } = report;
    switch (dataset) {
      case "daily": return table(["Local date", "Executions", "Passed", "Failed", "Errors", "Cancelled", "Skipped", "Regressions", "Mean response (ms)", "Median (ms)", "P95 (ms)"],
        m.activity.map((d) => [d.label, d.count, d.passed, d.failed, d.errors, d.cancelled, d.skipped, d.regressions, d.duration, d.median, d.p95]));
      case "http": return table(["HTTP status", "Responses"], m.httpStatuses.map((s) => [s.status, s.count]));
      case "slow": return table(["Endpoint", "Samples", "Mean response (ms)"], m.slowest.map((s) => [s.label, s.count, s.duration]));
      case "failures": return table(["Definition", "Executions", "Failed"], m.failing.map((f) => [f.label, f.count, f.failed]));
      default: return table(["Project", "From (inclusive, UTC)", "To (exclusive, UTC)", "Time zone", "Executions", "Passed", "Failed", "Errors", "Cancelled", "Skipped",
        "Success rate (fraction)", "Mean response (ms)", "Median (ms)", "P95 (ms)", "Test cases", "Assertions", "Assertions passed", "Assertion pass rate (fraction)", "Regressions"],
      [[report.project, report.from, report.toExclusive, report.timeZone, m.total, m.passed, m.failed, m.errors, m.cancelled, m.skipped, m.successRate, m.average,
        m.median, m.p95, m.testCases, m.assertions, m.assertionsPassed, m.assertionPassRate, m.regressions]]);
    }
  }
  const { runs } = report;
  switch (dataset) {
    case "tests": return table(["Execution", "Started (UTC)", "Case or result", "Position", "Row type", "Outcome", "Duration (ms)", "HTTP status", "Assertion",
      "Assertion passed", "Expected", "Observed", "Message", "Capture"],
    runs.flatMap((run) => (run.results ?? []).flatMap((r) => {
      const base = [run.name, run.startedAt, r.name, r.position] as const;
      return [[...base, "Case", historyOutcomes[r.status], r.durationMs, r.httpStatus, null, null, null, null, r.message, r.capture] as const,
        ...r.assertions.map((a) => [...base, "Assertion", a.passed ? "Passed" : "Failed", null, null, a.type, a.passed,
          JSON.stringify(a.expected), JSON.stringify(a.actual), a.message, r.capture] as const)];
    })));
    case "steps": return table(["Workflow", "Started (UTC)", "Step", "Name", "Method", "Endpoint", "Outcome", "Duration (ms)", "HTTP status",
      "Assertions passed", "Assertions total", "Variables extracted", "Message", "Capture"],
    runs.flatMap((run) => (run.results ?? []).map((r) => [run.name, run.startedAt, r.position, r.name, r.method, r.endpoint, historyOutcomes[r.status],
      r.durationMs, r.httpStatus, r.assertions.filter(({ passed }) => passed).length, r.assertions.length, r.extractedVariables, r.message, r.capture] as const)));
    case "differences": return table(["Comparison", "Started (UTC)", "Baseline HTTP status", "Observed HTTP status", "Path", "Difference", "Severity"],
      runs.flatMap((run) => run.regression?.differences.map((d) => [run.name, run.startedAt, run.regression?.baselineHttpStatus, run.regression?.observedHttpStatus,
        d.path, d.category, d.severity] as const) ?? []));
    default: return table(["Execution", "Type", "Project", "Environment", "Started (UTC)", "Finished (UTC)", "Outcome", "Duration (ms)", "Response (ms)",
      "Method", "Endpoint", "HTTP status", "Test cases", "Assertions", "Assertions passed", "Definition revision", "Environment revision", "Definition state", "Capture", "Source", "Schedule", "Intended execution (UTC)", "Scheduled target revision"],
    runs.map((r) => [r.name, historyKinds[r.kind], r.project, r.environment, r.startedAt, r.finishedAt, historyOutcomes[r.status], r.durationMs, r.responseMs,
      r.method, r.endpoint, r.httpStatus, r.caseCount, r.assertionCount, r.assertionsPassed, r.definitionRevision, r.environmentRevision, r.definitionState, r.capture,
      r.source, r.schedule?.name, r.schedule?.intendedAt, r.schedule?.targetRevision]));
  }
}

function xml(value: string) {
  return value.toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);
}

type JUnitCase = Pick<ReportResult, "name" | "status" | "durationMs" | "message">;
const seconds = (ms: number | null) => Math.max(0, (ms ?? 0) / 1000).toFixed(3);
const skipped = ({ status }: JUnitCase) => status === "SKIPPED" || status === "CANCELLED";
const attributes = (cases: JUnitCase[]) =>
  `tests="${cases.length}" failures="${cases.filter(({ status }) => status === "FAIL").length}" errors="${cases.filter(({ status }) => status === "ERROR").length}" skipped="${cases.filter(skipped).length}" time="${seconds(cases.reduce((sum, item) => sum + (item.durationMs ?? 0), 0))}"`;

export function serializeJUnit(report: Extract<ReportData, { type: "executions" }>) {
  const suites = report.runs.map((run) => ({ run, cases: run.results?.flatMap((result): JUnitCase[] => {
    if (run.kind === "ASSERTION" && result.assertions.length && (result.status === "PASS" || result.status === "FAIL")) {
      return result.assertions.map((assertion) => ({ name: [assertion.type, assertion.path].filter(Boolean).join(" · "),
        status: assertion.passed ? "PASS" : "FAIL", durationMs: null, message: assertion.message }));
    }
    const failures = result.assertions.filter((assertion) => !assertion.passed).map((assertion) => assertion.message);
    return [{ name: result.name, status: result.status, durationMs: result.durationMs,
      message: [result.message, ...failures].filter(Boolean).join("\n") || null }];
  }) ?? [] }));
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="API Testing Studio" ${attributes(suites.flatMap(({ cases }) => cases))}>`];
  for (const { run, cases } of suites) {
    lines.push(`  <testsuite name="${xml(run.name)}" timestamp="${run.startedAt}" ${attributes(cases)}>`);
    if (run.schedule) lines.push(`    <properties><property name="execution.source" value="Scheduled"/><property name="schedule.id" value="${xml(run.schedule.id ?? "")}"/><property name="schedule.intendedAt" value="${xml(run.schedule.intendedAt ?? "")}"/></properties>`);
    lines.push(`    <properties><property name="studio.schemaVersion" value="1"/><property name="studio.executionType" value="${run.kind}"/><property name="studio.durationSeconds" value="${seconds(run.durationMs)}"/></properties>`);
    for (const item of cases) {
      const start = `    <testcase classname="${xml(run.name)}" name="${xml(item.name)}"${item.durationMs == null ? "" : ` time="${seconds(item.durationMs)}"`}`;
      const outcome = item.status === "FAIL" ? "failure" : item.status === "ERROR" ? "error" : skipped(item) ? "skipped" : null;
      const result = historyOutcomes[item.status];
      lines.push(outcome ? `${start}><${outcome} type="${result}" message="${result}">${xml(item.message ?? result)}</${outcome}></testcase>` : start + "/>");
    }
    lines.push("  </testsuite>");
  }
  return lines.concat("</testsuites>", "").join("\n");
}

export const reportMime: Record<ReportFormat, string> = {
  pdf: "application/pdf", csv: "text/csv; charset=utf-8", json: "application/json; charset=utf-8", junit: "application/xml; charset=utf-8",
};
export function reportFilename(report: ReportData, format: ReportFormat, dataset?: ReportDataset) {
  const subject = report.type === "analytics" ? report.project + "-analytics"
    : report.scope === "current" ? report.runs[0]?.name ?? "execution" : "execution-history";
  const single = report.type === "executions" && report.scope === "current" ? report.runs[0] : null;
  const slug = subject.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 65).replace(/^-+|-+$/g, "") || "report";
  const date = (value: string) => value.slice(0, 10);
  const range = report.type === "analytics" ? [report.metrics.activity[0]?.label ?? date(report.from), report.metrics.activity.at(-1)?.label ?? date(report.toExclusive)]
    : report.filters?.from && report.filters.toExclusive ? [date(report.filters.from), date(report.filters.toExclusive)] : null;
  return `api-testing-studio-${slug}${dataset && dataset !== "executions" ? "-" + dataset : ""}-${range ? range.join("-to-") : date(single?.startedAt ?? report.generatedAt)}.${format === "junit" ? "xml" : format}`;
}
