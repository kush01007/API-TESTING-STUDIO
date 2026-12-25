/** Purpose: Checks export contracts, redaction, format interoperability and PDF limits. */

import { expect, test, vi } from "vitest";
import type { ReportData, ReportResult, ReportRun } from "../../src/features/workspace/report-data";
import { reportOptions } from "../../src/features/workspace/report-data";
import { reportFilename, reportMime, reportTable, serializeCsv, serializeJUnit } from "../../src/services/report-formats";
import { reportSanitizer } from "../../src/services/report-sanitization";
import { renderReportPdf } from "../../src/services/report-pdf";

vi.mock("server-only", () => ({}));
const timestamp = "2026-12-01T01:02:03.000Z";
const id = "00000000-0000-4000-8000-000000000001";
const options = { format: "pdf", scope: { mode: "current", ids: [id] }, sections: ["summary"] };
const result: ReportResult = { name: "Case <a>& 'quoted'", position: 1, status: "FAIL", durationMs: 1250,
  method: "GET", endpoint: "https://example.test/products", httpStatus: 200, message: "Unexpected <value>&\u0001",
  capture: "Captured", assertions: [{ type: "status", path: null, passed: false, actual: 200, expected: 201, message: "Expected 201." }] };
const run: ReportRun = { name: "Café / checkout", project: "Products", environment: null, kind: "SUITE", status: "FAIL",
  startedAt: timestamp, finishedAt: timestamp, durationMs: 1400, responseMs: null, method: "GET", endpoint: result.endpoint, httpStatus: 200,
  definitionRevision: timestamp, environmentRevision: null, definitionState: "deleted-or-unlinked",
  caseCount: 1, assertionCount: 1, assertionsPassed: 0, capture: "Captured", results: [result] };
const report: Extract<ReportData, { type: "executions" }> = { schemaVersion: 1, type: "executions", scope: "current",
  generatedAt: timestamp, filters: null, cutoff: null, runs: [run] };

test("validates export choices, query keys, timestamps, duplicates and a projected suite case", () => {
  expect(reportOptions({ ...options, scope: { ...options.scope, casePosition: 2 } }).scope).toMatchObject({ mode: "current", casePosition: 2 });
  expect(() => reportOptions({ ...options, scope: { mode: "selected", ids: [id, id] } })).toThrow("each execution only once");
  expect(() => reportOptions({ ...options, scope: { mode: "selected", ids: [id], casePosition: 1 } })).toThrow("retained test case");
  expect(() => reportOptions({ ...options, scope: { mode: "filtered", query: "page=1", cutoff: timestamp } })).toThrow("unsupported filter");
  expect(() => reportOptions({ ...options, scope: { mode: "filtered", query: "kind=CASE&kind=SUITE", cutoff: timestamp } })).toThrow("unsupported filter");
  expect(() => reportOptions({ ...options, scope: { mode: "filtered", query: "", cutoff: "9999-12-01T01:02:03.000Z" } })).toThrow("Refresh History");
  expect(() => reportOptions({ ...options, format: "junit", scope: { mode: "analytics", query: "" } })).toThrow("JUnit requires");
  expect(() => reportOptions({ ...options, format: "csv", dataset: "daily" })).toThrow("CSV dataset");
});

test("serializes BOM Unicode with CRLF rows, quoted multiline cells and formula protection", () => {
  const csv = serializeCsv({ columns: ["name", "duration"], rows: [
    ['Café,"line"\nnext', 12], ["\u200B\t=1+1", null], [" \u0001+4", -7], ["\rplain", true], ["   ＠SUM(A1)", 0],
  ] });
  expect(csv).toBe('\uFEFF"name","duration"\r\n"Café,""line""\nnext",12\r\n"\'\u200B\t=1+1",\r\n"\' \u0001+4",-7\r\n"\'\rplain",true\r\n"\'   ＠SUM(A1)",0\r\n');
  expect(serializeCsv(reportTable({ ...report, runs: [] }, "tests")).trim().split("\r\n")).toHaveLength(1);
  const testRows = reportTable(report, "tests").rows;
  expect(testRows.map((row) => [row[4], row[6]])).toEqual([["Case", 1250], ["Assertion", null]]);
});

test("preserves JUnit result semantics, counts, XML escaping and timing without aggregate duplicates", () => {
  const results = [result, { ...result, status: "ERROR" }, { ...result, status: "SKIPPED" }, { ...result, status: "CANCELLED" }, { ...result, status: "PASS" }] satisfies ReportResult[];
  const xml = serializeJUnit({ ...report, runs: [{ ...run, results }] });
  expect(xml).toContain('tests="5" failures="1" errors="1" skipped="2" time="6.250"');
  expect(xml).toContain('name="Case &lt;a&gt;&amp; &apos;quoted&apos;" time="1.250"');
  expect(xml).toContain('<failure type="Failed"');
  expect(xml).toContain('<error type="Error"');
  expect(xml).toContain('<skipped type="Skipped"');
  expect(xml).toContain('<skipped type="Cancelled"');
  expect(xml).toContain("Unexpected &lt;value&gt;&amp;");
  expect(xml).not.toContain("\u0001");
  const assertion = serializeJUnit({ ...report, runs: [{ ...run, kind: "ASSERTION", results: [result] }] });
  expect(assertion.match(/<testcase /g)).toHaveLength(1);
  expect(assertion).toContain('name="status"');
});

test("screens credentials, opaque aliases, upload metadata, private paths and empty captures", () => {
  const request = { url: "https://user:pass@example.test/products?token=synthetic-token&keep=private", method: "POST",
    auth: { type: "api-key", name: "x-custom", value: "custom-credential" },
    body: { attachment: { name: "private-file.txt", content: "File contents omitted", bytes: 10 }, password: "synthetic-pass" },
    headers: [["Authorization", "Basic " + Buffer.from("person:lock").toString("base64")], ["Cookie", "sid=synthetic-cookie"], ["Content-Type", "application/json"]] };
  const response = { bodyFormat: "text", body: "synthetic-pass lock C:\\Users\\fixture\\a.txt", capture: { complete: false },
    headers: { "set-cookie": "sid=synthetic-cookie", "x-custom": "custom-credential" } };
  const safe = reportSanitizer([request, response, { path: "$.password", previous: "old-secret" }]);
  expect(safe.endpoint(request.url)).toBe("https://example.test/products");
  expect(safe.capture(null, false)).toBeNull();
  const wide = JSON.stringify([safe.capture(request, true), safe.capture(response, false), safe.text("synthetic-cookie custom-credential old-secret person")]);
  for (const secret of ["synthetic-pass", "synthetic-cookie", "synthetic-token", "custom-credential", "private-file.txt", "a.txt", "old-secret", "person", "lock"]) {
    expect(wide).not.toContain(secret);
  }
  expect(wide).toContain("[uploaded file omitted]");
  expect(wide).toContain('"truncated":true');
  expect(() => reportSanitizer([{ password: "x".repeat(9000) }])).toThrow("export limit");
});

test("renders selectable A4 PDFs with local fonts and safe file metadata", async () => {
  const pdf = await renderReportPdf(report, ["summary", "results"]);
  expect(pdf.toString("ascii", 0, 5)).toBe("%PDF-");
  expect(/\/MediaBox \[0 0 595\.28\d* 841\.89\d*\]/.test(pdf.toString("latin1"))).toBe(true);
  expect(pdf.toString("latin1")).toContain("/ToUnicode");
  expect(reportFilename(report, "pdf")).toBe("api-testing-studio-cafe-checkout-2026-12-01.pdf");
  expect(reportMime).toMatchObject({ pdf: "application/pdf", csv: "text/csv; charset=utf-8", junit: "application/xml; charset=utf-8" });
}, 15000);

test("rejects PDFs above the page budget instead of dropping result pages", async () => {
  const oversized = { ...report, runs: Array.from({ length: 25 }, () => ({ ...run, message: "Unbroken".repeat(3000) })) };
  await expect(renderReportPdf(oversized, ["summary"])).rejects.toThrow("60 pages");
});
