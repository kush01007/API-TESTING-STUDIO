/** Purpose: Exports filtered coverage and failure summaries without raw execution bodies or credentials. */

import "server-only";
import { coverageSummary, type CoverageStatus } from "@/engine/coverage/coverage";
import { historySource } from "@/features/workspace/history-data";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";
import type { Dashboard } from "./coverage";
import { reportMime, serializeCsv } from "./report-formats";
import { reportSanitizer } from "./report-sanitization";

export async function coverageReport(data: Dashboard, params: URLSearchParams) {
  const format = params.get("format");
  if (format !== "csv" && format !== "json" && format !== "pdf") throw new WorkspaceInputError("Choose CSV, JSON or PDF.");
  const clean = reportSanitizer([]).text;
  const method = params.get("method"), status = params.get("state") as CoverageStatus | null;
  const query = (params.get("q") ?? "").toLowerCase();
  const filtered = data.endpoints.filter((row) => (!method || row.method === method) && (!status || row.status === status)
    && row.key.toLowerCase().includes(query));
  const summary = coverageSummary(filtered);
  const generatedAt = new Date().toISOString();
  const endpoints = filtered.map((row) => ({
    endpoint: clean(row.key), status: row.status, configured: row.cases.length, notRun: row.notRun, neverRun: row.neverRun,
    executed: row.observed, successful: row.successful, assertions: row.assertions.join(", "),
    missing: row.gaps.filter((gap) => !gap.covered).map(({ label }) => clean(label)).join(", "), last: row.last,
  }));
  const failures = data.groups.filter(({ latest }) => (!method || latest.endpoint.startsWith(method + " "))
    && latest.endpoint.toLowerCase().includes(query)).map(({ latest, first, count, prior, intermittent }) => ({
    endpoint: clean(latest.endpoint), case: clean(latest.name), category: latest.diagnosis?.category, count, first,
    latest: latest.date, lastPass: prior?.date, environment: clean(latest.environment), source: historySource(latest.source),
    intermittent, execution: latest.id,
  }));
  const range = [params.get("from"), params.get("to")].join(" – ");
  const scope = "Registered endpoints only · " + (data.limited ? "Limited sample" : "Retained evidence") + " · " + range;
  const sections = [
    { title: "Endpoint coverage", columns: ["Endpoint", "State", "Cases", "Not run", "Missing scenarios"],
      widths: [160, 65, 45, 45, 204], rows: endpoints.map((row) => [row.endpoint, row.status, row.configured, row.notRun, row.missing]) },
    { title: "Failure groups · up to 500", columns: ["Endpoint", "Case", "Category", "Count", "Latest", "Source"],
      widths: [120, 95, 94, 40, 100, 70], rows: failures.map((row) => [row.endpoint, row.case, row.category, row.count, row.latest, row.source]) },
  ];
  const headers = { "Content-Type": reportMime[format], "Content-Disposition": 'attachment; filename="coverage.' + format + '"',
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (format === "json") return Response.json({ generatedAt, scope, summary, endpoints, failures }, { headers });
  if (format === "csv") {
    const columns = ["Scope", "Type", "Endpoint", "State or category", "Cases or occurrences", "Not run", "Missing scenarios", "Case", "Latest", "Source", "Environment", "Last pass"];
    const rows = [
      ...endpoints.map((row) => [scope, "Coverage", row.endpoint, row.status, row.configured, row.notRun, row.missing, "", row.last]),
      ...failures.map((row) => [scope, "Failure", row.endpoint, row.category, row.count, "", "", row.case, row.latest, row.source, row.environment, row.lastPass]),
    ];
    return new Response(serializeCsv({ columns, rows }), { headers });
  }
  const { renderTablePdf } = await import("./report-pdf");
  const pdf = await renderTablePdf("API coverage and failures", [scope, summary.executed + " of " + summary.total + " endpoints tested in this range"], generatedAt, sections);
  return new Response(new Uint8Array(pdf), { headers });
}
