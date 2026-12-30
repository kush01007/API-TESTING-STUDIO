/** Purpose: Renders paginated, selectable A4 reports from the shared export schema. */

import { join } from "node:path";
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { historyKinds, historyOutcomes } from "@/features/workspace/history-data";
import type { ReportData, ReportSection } from "@/features/workspace/report-data";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import { reportTable, type ReportCell } from "./report-formats";

const family = "Studio Report Geist";
const mono = "Studio Report Geist Mono";
const fontDir = join(process.cwd(), "node_modules", "geist", "dist", "fonts", "geist-sans");
Font.register({ family, fonts: [
  { src: join(fontDir, "Geist-Regular.ttf"), fontWeight: 400 },
  { src: join(fontDir, "Geist-Bold.ttf"), fontWeight: 700 },
] });
Font.register({ family: mono, src: join(fontDir, "..", "geist-mono", "GeistMono-Regular.ttf") });

const ink = "#17212D";
const muted = "#485769";
const blue = "#005BD0";
const border = "#D4DBE4";
const statusColors: Record<string, string> = { Passed: "#17623D", Failed: "#A42532", Error: "#86520B", Cancelled: muted, Skipped: muted };
const width = 519;
const textSize = 9.5;
const lineHeight = 12;
const pageLimit = 60;
const styles = StyleSheet.create({
  // With manual pagination Yoga measures an unwrapped page from its children.
  page: { minHeight: 841.89, maxHeight: 841.89, backgroundColor: "#FFFFFF", color: ink, padding: 38, fontFamily: family, fontSize: textSize },
  brand: { color: blue, fontWeight: 700, fontSize: 9, marginBottom: 6 },
  title: { fontSize: 23, fontWeight: 700, lineHeight: 27 / 23, marginBottom: 7 },
  subtitle: { color: muted, fontSize: 9, lineHeight: 13 / 9 },
  section: { fontSize: 13, lineHeight: 16 / 13, fontWeight: 700, marginTop: 10, marginBottom: 5 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: border, paddingVertical: 4 },
  cell: { paddingHorizontal: 6 },
  cellText: { fontSize: textSize, lineHeight: lineHeight / textSize },
  footer: { position: "absolute", left: 38, right: 38, bottom: 26, borderTopWidth: 0.6, borderTopColor: border,
    paddingTop: 7, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: muted },
});

type Section = { title: string; columns: string[]; widths: number[]; rows: readonly (readonly ReportCell[])[]; codeColumn?: number };
const section = (title: string, columns: string[], widths: number[], rows: Section["rows"]): Section => ({ title, columns, widths, rows });
const iso = (value: string | null) => value ? value.replace("T", " ").replace(/\.\d+Z$/, " UTC") : "Unavailable";
const number = (value: number | null) => value == null ? "Unavailable" : Number(value.toFixed(2)).toString();
const time = (value: number | null) => value == null ? "Unavailable" : number(value) + " ms";
const rate = (value: number | null) => value == null ? "Unavailable" : number(value * 100) + "%";
const valueText = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value) ?? "Unavailable";
const evidenceText = (value: unknown) => {
  if (value == null) return "Capture unavailable";
  const serialized = JSON.stringify(value, null, 2);
  return serialized.length > 12000 ? serialized.slice(0, 12000).toWellFormed() + "\n[PDF evidence truncated]" : serialized;
};

function reportSections(report: ReportData, selected: ReportSection[]) {
  if (report.type === "analytics") {
    const { metrics } = report;
    return [
      section("Execution summary", ["Executions", "Passed", "Failed", "Errors", "Cancelled", "Skipped", "Success rate"], [76, 67, 67, 67, 74, 67, 101],
        [[metrics.total, metrics.passed, metrics.failed, metrics.errors, metrics.cancelled, metrics.skipped, rate(metrics.successRate)]]),
      section("Performance and test metrics", ["Mean", "Median", "P95", "Test cases", "Assertion pass rate", "Regressions"], [82, 82, 82, 82, 110, 81],
        [[time(metrics.average), time(metrics.median), time(metrics.p95), metrics.testCases,
          `${rate(metrics.assertionPassRate)} (${metrics.assertionsPassed}/${metrics.assertions})`, metrics.regressions]]),
      section("Daily activity and response times (ms)", ["Local date", "Runs", "Pass", "Fail", "Error", "Cancel", "Skip", "Regressed", "Mean", "Median", "P95"],
        [65, 38, 39, 39, 40, 48, 40, 69, 45, 52, 44],
        metrics.activity.map((day) => [day.label, day.count, day.passed, day.failed, day.errors, day.cancelled, day.skipped, day.regressions,
          day.duration == null ? null : number(day.duration), day.median == null ? null : number(day.median), day.p95 == null ? null : number(day.p95)])),
      section("HTTP status distribution", ["Status code", "Responses"], [259, 260], reportTable(report, "http").rows),
      section("Slowest repeat endpoints", ["Endpoint", "Samples", "Mean response"], [337, 76, 106],
        metrics.slowest.map((row) => [row.label, row.count, time(row.duration)])),
      section("Frequently failing requests and suites", ["Definition", "Executions", "Failed"], [337, 99, 83], reportTable(report, "failures").rows),
    ];
  }
  const blocks: Section[] = [];
  if (report.filters) blocks.push(section("History filters", ["Scope", "Applied value"], [131, 388], [
    ["Snapshot", iso(report.cutoff)], ...Object.entries(report.filters).map(([key, value]) =>
      [key === "toExclusive" ? "Through (exclusive)" : key[0].toUpperCase() + key.slice(1), value]),
  ]));
  if (!report.runs.length) return [...blocks, section("Execution summary", ["Scope"], [width], [["No retained executions matched these filters."]])];
  if (report.runs.length > 1 && selected.includes("summary")) {
    const outcome = (status: keyof typeof historyOutcomes) => report.runs.filter((run) => run.status === status).length;
    const complete = outcome("PASS") + outcome("FAIL") + outcome("ERROR");
    blocks.push(section("Execution summary", ["Executions", "Passed", "Failed", "Errors", "Cancelled", "Skipped", "Success rate"], [76, 67, 67, 67, 74, 67, 101],
      [[report.runs.length, outcome("PASS"), outcome("FAIL"), outcome("ERROR"), outcome("CANCELLED"), outcome("SKIPPED"), rate(complete ? outcome("PASS") / complete : null)]]));
  }
  for (const run of report.runs) {
    const title = report.runs.length > 1 ? run.name + " · " + historyKinds[run.kind] : "Execution details";
    const summary: ReportCell[][] = [
      ["Resource", run.name], ["Project / environment", run.project + " / " + (run.environment ?? "Unavailable")],
      ["Started / finished", iso(run.startedAt) + " / " + iso(run.finishedAt)],
      ["Source", run.schedule ? `${run.source ?? "Scheduled"} · ${run.schedule.name ?? "Schedule"} · intended ${iso(run.schedule.intendedAt)}` : run.source ?? "Manual"],
      ["Revisions", `Definition: ${iso(run.definitionRevision)}\nEnvironment: ${iso(run.environmentRevision)}`],
      ["Definition and evidence", `${run.definitionState === "deleted-or-unlinked" ? "Definition deleted or unlinked" : run.definitionState === "available" ? "Definition linked" : "Definition link unavailable"} · ${run.capture}`],
    ];
    if (selected.includes("summary")) blocks.push(section(title, ["Metadata", "Value"], [134, 385], summary));
    if (selected.includes("summary") || selected.includes("performance")) {
      blocks.push(section("Execution result", ["Method", "Endpoint", "HTTP", "Outcome", "Duration"], [58, 250, 49, 73, 89],
        [[run.method ?? "—", run.endpoint, run.httpStatus, historyOutcomes[run.status], time(run.durationMs)]]));
    }
    if (selected.includes("performance") || (selected.includes("summary") && run.caseCount)) {
      const results = run.results ?? [];
      const counts = (status: keyof typeof historyOutcomes) => results.filter((item) => item.status === status).length;
      const metrics: ReportCell[][] = [];
      if (selected.includes("performance")) metrics.push(["HTTP response time", time(run.responseMs)]);
      if (run.caseCount) metrics.push(["Test cases", run.caseCount]);
      if (results.length) metrics.push(["Result outcomes", `${counts("PASS")} passed · ${counts("FAIL")} failed · ${counts("ERROR")} errors · ${counts("CANCELLED")} cancelled · ${counts("SKIPPED")} skipped`]);
      if (run.assertionCount) metrics.push(["Assertion pass rate", `${rate((run.assertionsPassed ?? 0) / run.assertionCount)} (${run.assertionsPassed ?? 0}/${run.assertionCount})`]);
      blocks.push(section("Performance and assertion summary", ["Metric", "Value"], [160, 359], metrics));
    }
    if ((run.kind === "WORKFLOW" ? selected.includes("steps") : selected.includes("results")) && run.results) {
      const workflow = run.kind === "WORKFLOW";
      blocks.push(workflow
        ? section("Workflow steps", ["#", "Step / request", "Outcome", "Duration", "Checks"], [25, 246, 72, 72, 104],
          run.results.map((r) => [r.position, [r.name, [r.method, r.endpoint].filter(Boolean).join(" ")].filter(Boolean).join("\n"), historyOutcomes[r.status],
            time(r.durationMs), `${r.assertions.filter((a) => a.passed).length}/${r.assertions.length} passed\n${r.extractedVariables ?? 0} extracted`]))
        : section("Test and assertion results", ["Case / check", "Expected", "Observed", "Outcome", "Duration"], [137, 116, 116, 75, 75],
          run.results.flatMap((r) => [[r.name, r.assertions.length ? r.assertions.length + (r.assertions.length === 1 ? " check" : " checks") : null,
            r.httpStatus ? "HTTP " + r.httpStatus : null, historyOutcomes[r.status], time(r.durationMs)],
          ...r.assertions.map((a) => [[r.name, a.type, a.path].filter(Boolean).join(" · "), valueText(a.expected), valueText(a.actual), a.passed ? "Passed" : "Failed", "—"])])));
    }
    if (run.regression && selected.includes("differences")) {
      const reg = run.regression;
      blocks.push(section("Regression comparison", ["Snapshot", "HTTP status", "Response time"], [259, 120, 140],
        [["Baseline", reg.baselineHttpStatus, time(reg.baselineResponseMs)], ["Observed", reg.observedHttpStatus, time(reg.observedResponseMs)]]));
      const values = selected.includes("evidence");
      blocks.push(values
        ? section("Regression differences", ["Path", "Difference", "Severity", "Previous / observed"], [124, 93, 82, 220],
          reg.differences.map((d) => [d.path, d.category, d.severity, `Previous: ${valueText(d.previous)}\nObserved: ${valueText(d.current)}`]))
        : section("Regression differences", ["Path", "Difference", "Severity"], [221, 175, 123],
          reg.differences.map((d) => [d.path, d.category, d.severity])));
    }
    const failures: ReportCell[][] = [];
    if (run.message) failures.push([run.name, historyOutcomes[run.status], run.message]);
    if (run.kind === "WORKFLOW" ? selected.includes("steps") : selected.includes("results")) {
      for (const r of run.results ?? []) if (r.status !== "PASS") {
        const messages = [r.message, ...r.assertions.filter((a) => !a.passed).map((a) => a.message)].filter(Boolean);
        failures.push([r.name, historyOutcomes[r.status], messages.length ? messages.join("\n") : r.capture]);
      }
    }
    if (failures.length) blocks.push(section("Failure and interruption details", ["Result", "Outcome", "Detail"], [142, 75, 302], failures));
    if (selected.includes("evidence")) {
      const rows: ReportCell[][] = [];
      if (run.evidence) {
        rows.push(["Request", evidenceText(run.evidence.request)], ["Response", evidenceText(run.evidence.response)]);
        if (run.evidence.baseline !== undefined) rows.push(["Baseline", evidenceText(run.evidence.baseline)]);
      }
      for (const result of run.results ?? []) if (result.evidence) {
        rows.push([`${result.name}\nRequest`, evidenceText(result.evidence.request)], [`${result.name}\nResponse`, evidenceText(result.evidence.response)]);
      }
      blocks.push({ ...section("Sanitized captured evidence", ["Source", "Evidence"], [132, 387], rows), codeColumn: 1 });
    }
  }
  return blocks;
}

type PdfRow = { cells: string[]; height: number; header?: boolean; colors?: string[] };
type PdfBlock = { title: string; widths: number[]; rows: PdfRow[]; codeColumn?: number };

export function renderReportPdf(report: ReportData, contents: ReportSection[]) {
  const single = report.type === "executions" && report.runs.length === 1 ? report.runs[0] : null;
  const title = report.type === "analytics" ? "Execution analytics" : single ? historyKinds[single.kind] + " report" : "Execution History report";
  const subtitle = report.type === "analytics" ? [report.project, `${iso(report.from)} to ${iso(report.toExclusive)} (exclusive)`, `Local calendar: ${report.timeZone}`]
    : single ? [single.name, single.project + (single.environment ? " · " + single.environment : ""), iso(single.startedAt)]
      : [`${report.runs.length} retained executions`, report.scope === "filtered" ? "All matching History filters" : "Selected History executions",
        ...(report.cutoff ? ["Snapshot: " + iso(report.cutoff)] : [])];
  return renderTablePdf(title, subtitle, report.generatedAt, reportSections(report, contents));
}

export async function renderTablePdf(title: string, subtitle: string[], generatedAt: string, sections: ReturnType<typeof reportSections>) {
  const regular = { fontFamily: family, fontWeight: 400 };
  const bold = { fontFamily: family, fontWeight: 700 };
  const codeFace = { fontFamily: mono, fontWeight: 400 };
  await Promise.all([Font.load(regular), Font.load(bold), Font.load(codeFace)]);
  const font = Font.getFont(regular).data!;
  const headingFont = Font.getFont(bold).data!;
  const codeFont = Font.getFont(codeFace).data!;
  const safeText = (value: string, codeBlock: boolean) => Array.from(value.toWellFormed()).map((letter) => {
    const code = letter.codePointAt(0)!;
    return letter === "\n" ? letter : letter === "\t" ? "  " : code < 32 ? "" :
      font.hasGlyphForCodePoint(code) && headingFont.hasGlyphForCodePoint(code) && (!codeBlock || codeFont.hasGlyphForCodePoint(code))
        ? letter : `[U+${code.toString(16).toUpperCase()}]`;
  }).join("");
  function lines(value: ReportCell, cellWidth: number, heading = false, codeBlock = false) {
    const face = codeBlock ? codeFont : heading ? headingFont : font;
    const size = codeBlock ? 9 : textSize;
    const wrapped: string[] = [];
    for (const paragraph of safeText(value == null ? "—" : String(value), codeBlock).split("\n")) {
      let line = "";
      let advance = 0;
      // Break between words when possible; split unbroken endpoints and JSON tokens by glyph width.
      for (const word of paragraph.match(/\S+\s*|\s+/g) ?? []) {
        const glyphs = Array.from(word, (letter) => ({ letter,
          width: face.glyphForCodePoint(letter.codePointAt(0)!).advanceWidth * size / face.unitsPerEm + 0.12 }));
        if (line && advance + glyphs.reduce((sum, glyph) => sum + glyph.width, 0) > cellWidth - 13) {
          wrapped.push(line.trimEnd()); line = ""; advance = 0;
        }
        for (const glyph of glyphs) {
          if (advance + glyph.width > cellWidth - 13 && line) { wrapped.push(line.trimEnd()); line = ""; advance = 0; }
          line += glyph.letter;
          advance += glyph.width;
        }
      }
      wrapped.push(line.trimEnd());
    }
    return codeBlock ? wrapped.map((line) => line.replace(/^ +/, (spaces) => "\u00a0".repeat(spaces.length))) : wrapped;
  }
  const masthead = subtitle.flatMap((label) => lines(label, width));
  const mastheadHeight = Math.max(101, 62 + masthead.length * 13);
  const pages: PdfBlock[][] = [[]];
  // Reserve the first-page masthead and the bottom folio before placing rows.
  let available = 748 - mastheadHeight;
  const nextPage = () => {
    if (pages.length === pageLimit) throw new WorkspaceInputError("This PDF exceeds 60 pages. Narrow the scope, remove detailed evidence, or export JSON or CSV.");
    pages.push([]);
    available = 730;
  };
  for (const source of sections) {
    // Widths are normalized to the portrait content box, including wide analytics tables.
    const total = source.widths.reduce((sum, size) => sum + size, 0);
    const widths = source.widths.map((size) => size * width / total);
    const header = source.columns.map((name, index) => lines(name, widths[index], true));
    const headerRow = { cells: header.map((cell) => cell.join("\n")), height: Math.max(...header.map((cell) => cell.length)) * lineHeight + 9, header: true };
    const required = 32 + headerRow.height;
    let block: PdfBlock | undefined;
    let continuation = false;
    for (const row of source.rows.length ? source.rows : [["No retained entries"]]) {
      const cells = row.map((value, index) => lines(value, widths[index], false, source.codeColumn === index));
      const count = Math.max(...cells.map((cell) => cell.length));
      for (let offset = 0; offset < count;) {
        const remaining = count - offset;
        const rowMinimum = remaining <= 20 ? remaining * lineHeight + 9 : 4 * lineHeight + 9;
        if (available < (block ? 0 : required) + rowMinimum) { nextPage(); block = undefined; }
        if (!block) {
          block = { title: source.title + (continuation ? " (continued)" : ""), widths, rows: [headerRow], codeColumn: source.codeColumn };
          pages.at(-1)!.push(block);
          available -= required;
          continuation = true;
        }
        const capacity = Math.floor((available - 9) / lineHeight);
        const take = Math.min(capacity, remaining);
        const height = take * lineHeight + 9;
        block.rows.push({ height, cells: cells.map((cell, index) => !offset || index !== 0 || cells.length < 2 || cell.length > offset
          ? cell.slice(offset, offset + take).join("\n") : (cell[0] ?? "") + " (cont.)"),
          colors: row.map((cell) => statusColors[String(cell)] ?? ink) });
        available -= height;
        offset += take;
      }
    }
  }
  if (!pages[0].length) pages[0].push({ title: "Report contents", widths: [width], rows: [{ cells: ["No optional sections selected."], height: 24 }] });
  return renderToBuffer(<Document title={title} author="API Testing Studio" creator="API Testing Studio" creationDate={new Date(generatedAt)}>
    {pages.map((blocks, page) => <Page key={page} size="A4" style={styles.page} wrap={false}>
      {page === 0 && <View style={{ height: mastheadHeight, borderBottomWidth: 0.7, borderBottomColor: border }}>
        <Text style={styles.brand}>API Testing Studio</Text>
        <Text style={styles.title}>{title}</Text>
        {masthead.map((label, i) => <Text key={i} style={styles.subtitle}>{label}</Text>)}
      </View>}
      {blocks.map((block, i) => <View key={i}>
        <Text style={styles.section}>{lines(block.title, 385, true).slice(0, 1).join("")}</Text>
        {block.rows.map((row, j) => <View key={j} style={[styles.row, { height: row.height, backgroundColor: row.header ? "#EEF2F7" : j % 2 === 0 ? "#F8FAFC" : "#FFFFFF" }]}>
          {row.cells.map((cell, k) => <View key={k} style={[styles.cell, { width: block.widths[k] }]}>
            <Text style={[styles.cellText, { fontWeight: row.header ? 700 : 400, color: row.header ? muted : row.colors?.[k] ?? ink },
              !row.header && block.codeColumn === k ? { fontFamily: mono, fontSize: 9, lineHeight: lineHeight / 9 } : {}]}>{cell}</Text>
          </View>)}
        </View>)}
      </View>)}
      <View style={styles.footer}><Text>API Testing Studio</Text><Text>Generated {iso(generatedAt)}</Text><Text>Page {page + 1} of {pages.length}</Text></View>
    </Page>)}
  </Document>);
}
