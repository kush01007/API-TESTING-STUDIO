/** Purpose: Exports contract comparisons and aggregate validation evidence without payloads or secret values. */

import "server-only";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import { reportMime, serializeCsv } from "./report-formats";
import { reportSanitizer } from "./report-sanitization";
import type { ContractDetail } from "./contracts";

export async function contractReport(data: ContractDetail, format: string | null) {
  if (format !== "json" && format !== "csv" && format !== "pdf") throw new WorkspaceInputError("Choose CSV, JSON or PDF.");
  const { comparison, selected, counts, resources } = data;
  const clean = reportSanitizer([]).text;
  const generatedAt = new Date().toISOString();
  const changes = comparison.changes.map(({ operation, path, rule, severity, reason }) =>
    ({ operation: clean(operation), path: clean(path), rule, severity, reason }));
  const validation = counts.map((item) => ({ operation: clean(item.operation), status: item.status, count: item._count }));
  const impacts = resources.map(({ operation, kind, direct }) => ({ operation: clean(operation), kind, direct }));
  const scope = { name: clean(comparison.name), from: comparison.from, to: comparison.to, version: selected.number, limited: data.limited };
  const sections = [
    { title: "Compatibility", columns: ["Operation", "Severity", "Path", "Rule", "Reason"], widths: [116, 68, 105, 70, 160],
      rows: changes.map((row) => [row.operation, row.severity, row.path, row.rule, row.reason]) },
    { title: "Validation", columns: ["Operation", "Outcome", "Count"], widths: [260, 180, 79],
      rows: validation.map((row) => [row.operation, row.status, row.count]) },
    { title: "Affected resources", columns: ["Operation", "Resource", "Match"], widths: [260, 140, 119],
      rows: impacts.map((row) => [row.operation, row.kind, row.direct ? "Linked" : "Possible"]) },
  ];
  const headers = { "Content-Type": reportMime[format], "Content-Disposition": 'attachment; filename="contract.' + format + '"',
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (format === "json") return Response.json({ scope, generatedAt, changes, validation, impacts }, { headers });
  if (format === "csv") return new Response(serializeCsv({ columns: ["Contract", "From", "To", "Version", "Section", "Operation", "Result", "Detail", "Rule", "Reason"],
    rows: sections.flatMap((section) => section.rows.map((row) => [scope.name, scope.from, scope.to, scope.version, section.title, ...row])) }), { headers });
  const { renderTablePdf } = await import("./report-pdf");
  const pdf = await renderTablePdf("API contract review", [scope.name ?? "Contract", "Versions " + scope.from + " to " + scope.to + " · Validation v" + scope.version], generatedAt, sections);
  return new Response(new Uint8Array(pdf), { headers });
}
