/** Purpose: Checks report downloads and Chromium interactions with disposable data on the designated branch. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const origin = "http://127.0.0.1:3000";
const endpoint = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
const direct = new URL(process.env.DIRECT_URL);
const pool = new URL(process.env.DATABASE_URL);
assert.ok(direct.hostname === endpoint && pool.hostname.replace("-pooler.", ".") === endpoint && direct.pathname === pool.pathname);
assert.ok((await fetch(origin + "/design-preview")).ok, "Start the local development Workbench");
const target = "http://127.0.0.1:4000/api/products";
assert.ok((await fetch(target)).ok, "Start the local execution sandbox");
const output = join(tmpdir(), "api-studio-report-verification");
const sql = neon(direct.href);
const [workspace, foreignWorkspace, project, foreignProject, largeProject, saved, foreignRun] = Array.from({ length: 7 }, () => randomUUID());
const people = ["OWNER", "VIEWER", "EDITOR"].map((role) => ({ id: randomUUID(), role, token: randomBytes(32).toString("base64url") }));
const runIds = Object.fromEntries(["REQUEST", "SUITE", "CASE", "ASSERTION", "WORKFLOW", "REGRESSION", "LONG"].map((kind) => [kind, randomUUID()]));
const secret = "fixture-credential-" + randomUUID();
const file = "fixture-private-filename.dat";
const stamp = new Date(Date.now() - 60_000).toISOString();
const revision = "2026-12-01T14:00:00.000Z";
const scopes = ["summary", "results", "performance", "differences", "steps"];
const config = { url: target, method: "GET", headers: [["Authorization", "Bearer " + secret], ["Content-Type", "application/json"]],
  body: { password: secret, product: "Café", attachment: { bytes: 42, name: file, content: "File contents omitted" } } };
const captured = { kind: "response", statusCode: 200, durationMs: 134, headers: [["Set-Cookie", "sid=" + secret], ["Content-Type", "application/json"]],
  bodyFormat: "json", body: { item: "Café", password: secret, alias: secret } };
const assertion = { type: "status", passed: false, expected: 201, actual: 200, message: "Expected HTTP 201, received 200." };
const require = createRequire(import.meta.url);
const { chromium } = await import(pathToFileURL(require.resolve(process.env.STUDIO_PLAYWRIGHT_MODULE ?? "playwright")).href);
const b = (node, name) => node.getByRole("button", { name, exact: true });
const view = (name) => origin + "/?" + new URLSearchParams({ view: name, workspace, project });
const reportUrl = origin + "/api/workspace/reports";
let browser;
let seeded = false;

async function open(person, width = 1380, scheme = "light") {
  const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, timezoneId: "America/New_York", acceptDownloads: true });
  if (person) await context.addCookies([{ name: "studio-session", url: origin, value: person.token, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  return page;
}

const current = (id, scopeProject = project) => ({ mode: "current", ids: [id], projectId: scopeProject });
function api(page, scope, format = "json", sections = scopes, dataset, tenant = workspace) {
  return page.request.post(reportUrl, { headers: { origin, "x-studio-request": "1", "x-studio-workspace": tenant },
    data: { scope, format, sections, dataset } });
}
async function status(response, expected) {
  assert.equal(response.status(), expected, response.ok() ? response.statusText() : (await response.json()).message);
  return response;
}
async function pdf(page, key, scope, sections = scopes) {
  const response = await status(await api(page, scope, "pdf", sections), 200);
  const bytes = await response.body();
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.equal(response.headers()["content-type"], "application/pdf");
  assert.equal(response.headers()["cache-control"], "private, no-store");
  await writeFile(join(output, key + ".pdf"), bytes);
}
async function choose(page, trigger, format) {
  await trigger.click();
  await page.getByRole("menuitem", { name: format, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export report" });
  await dialog.waitFor();
  return dialog;
}
async function uiDownload(page, dialog) {
  const download = page.waitForEvent("download");
  await b(dialog, "Export").click();
  return readFile(await (await download).path());
}

try {
  await mkdir(output, { recursive: true });
  const { REQUEST, SUITE, CASE, ASSERTION, WORKFLOW, REGRESSION, LONG } = runIds;
  const runs = [
    [REQUEST, "Product validation", "REQUEST", "PASS", { request: config, execution: captured }],
    [SUITE, "Registration checks", "SUITE", "FAIL", { summary: {} }],
    [CASE, "Single product case", "CASE", "FAIL", { summary: {} }],
    [ASSERTION, "Response assertions", "ASSERTION", "FAIL", {}],
    [WORKFLOW, "Checkout workflow", "WORKFLOW", "ERROR", { summary: {} }],
    [REGRESSION, "Product contract comparison", "REGRESSION", "FAIL", { request: config, baseline: { ...captured, statusCode: 201 },
      response: captured, result: { status: "REGRESSION", differences: [
        { path: "$.product.stock", category: "value-changed", severity: "breaking", previous: 19, current: 0 },
        { path: "$.password", category: "value-changed", severity: "breaking", previous: secret, current: secret },
      ] } }],
    [LONG, "Long request and failure details", "REQUEST", "ERROR", {
      request: { ...config, url: target + "/" + "long-segment".repeat(86) + "?token=" + secret },
      execution: { kind: "network-error", message: "A captured sandbox failure reported " + "unbroken-error-token".repeat(90) +
        " and file:///C:/Users/example/internal.json " + secret },
    }],
  ];
  await sql.transaction([
    ...people.map(({ id }) => sql`INSERT INTO "User" ("id","email","name","passwordHash","emailVerifiedAt","updatedAt")
      VALUES (${id},${"report-fixture-" + id + "@example.test"},'Report fixture','fixture-only',now(),now())`),
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'Report verification','TEAM',now()),(${foreignWorkspace},'Foreign workspace','TEAM',now())`,
    ...people.map(({ id, role }) => sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${id},${role})`),
    ...people.map(({ id, token }) => sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES
      (${randomUUID()},${id},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`),
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'Café API verification',now()),
      (${foreignProject},${foreignWorkspace},'A different workspace',now()),(${largeProject},${workspace},'Volume verification',now())`,
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES
      (${saved},${project},'Products fixture','GET',${target},5000,'{"headers":[],"queries":[],"auth":{"type":"none"}}',now())`,
    sql`INSERT INTO "TestRun" (id,"projectId",name,kind,status,"durationMs") VALUES (${foreignRun},${foreignProject},'Foreign run','REQUEST','PASS',3)`,
    ...runs.map(([id, name, kind, outcome, evidence], index) => sql`INSERT INTO "TestRun" (id,"projectId",name,kind,status,"durationMs",target,method,
      "startedAt","finishedAt","definitionRevision","environmentName","environmentRevision","httpStatus","responseDurationMs",evidence)
      VALUES (${id},${project},${name},${kind},${outcome},168,${target},'GET',${stamp}::timestamp - ${index} * interval '1 second',${stamp},
        ${revision},'Test environment',${revision},${kind === "REQUEST" || kind === "REGRESSION" ? 200 : null},134,${JSON.stringify(evidence)}::jsonb)`),
    ...Array.from({ length: 24 }, (_, position) => {
      const outcome = ["PASS", "FAIL", "ERROR", "SKIPPED", "CANCELLED"][position % 5];
      const details = { request: config, response: captured, assertionResults: outcome === "PASS" ? [{ ...assertion, passed: true, expected: 200, message: "HTTP status matched." }]
        : outcome === "FAIL" ? [assertion] : [], message: outcome === "ERROR" ? "The captured connection ended before the assertion could run." : null };
      return sql`INSERT INTO "TestResult" (id,"runId",position,name,status,"durationMs","httpStatus",details)
        VALUES (${randomUUID()},${SUITE},${position},${"Registration case " + (position + 1)},${outcome},521,200,${JSON.stringify(details)}::jsonb)`;
    }),
    ...[[CASE, 0, "Single recorded case", "FAIL"], [ASSERTION, 0, "Response assertion checks", "FAIL"],
      [WORKFLOW, 0, "Load product", "PASS"], [WORKFLOW, 1, "Verify inventory", "ERROR"], [WORKFLOW, 2, "Reserve product", "SKIPPED"]]
      .map(([runId, position, name, outcome]) => sql`INSERT INTO "TestResult" (id,"runId",position,name,status,"durationMs","httpStatus",details)
        VALUES (${randomUUID()},${runId},${position},${name},${outcome},230,${["PASS", "FAIL"].includes(outcome) ? 200 : null},
          ${JSON.stringify({ request: config, response: ["PASS", "FAIL"].includes(outcome) ? captured : null,
            assertionResults: outcome === "PASS" ? [{ ...assertion, expected: 200, passed: true, message: "HTTP status matched." }] : outcome === "FAIL" ? [assertion] : [],
            variables: outcome === "PASS" ? [{ name: "hidden", path: "$.password", value: secret }] : [],
            message: outcome === "ERROR" ? "Inventory verification timed out." : null })}::jsonb)`),
    sql`INSERT INTO "TestRun" (id,"projectId",name,kind,status,"durationMs","startedAt","finishedAt")
      SELECT gen_random_uuid(),${project},'Filtered row ' || n,'REQUEST','PASS',n,${stamp}::timestamp - (n+20) * interval '1 second',${stamp}
      FROM generate_series(1, 35) n`,
    sql`INSERT INTO "TestRun" (id,"projectId",name,kind,status,"durationMs")
      SELECT gen_random_uuid(),${largeProject},'Volume row ' || n,'REQUEST','PASS',n FROM generate_series(1, 101) n`,
  ]);
  seeded = true;
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const [owner, viewer, editor, signedOut] = await Promise.all([open(people[0]), open(people[1], 390, "dark"), open(people[2]), open()]);
  await status(await api(signedOut, current(REQUEST)), 401);
  await status(await owner.request.post(reportUrl, { data: {} }), 403);
  await status(await api(owner, current(foreignRun, foreignProject), "json", scopes, undefined, foreignWorkspace), 404);
  await status(await api(owner, { mode: "selected", projectId: project, ids: [REQUEST, foreignRun] }), 404);
  await status(await api(viewer, current(REQUEST, largeProject)), 404);
  await status(await api(editor, current(REQUEST)), 200);
  if (process.env.STUDIO_REPORT_PRODUCTION_PORT) {
    assert.match(process.env.STUDIO_REPORT_PRODUCTION_PORT, /^\d{4,5}$/);
    const prod = await fetch(`http://127.0.0.1:${process.env.STUDIO_REPORT_PRODUCTION_PORT}/api/workspace/reports`, {
      method: "POST", headers: { origin: "https://studio.example.test", "x-studio-request": "1", "x-studio-workspace": workspace,
        "content-type": "application/json", cookie: "__Host-studio-session=" + people[0].token },
      body: JSON.stringify({ scope: current(REQUEST), format: "pdf", sections: ["summary", "evidence"] }),
    });
    assert.equal(prod.status, 200, prod.ok ? "" : (await prod.json()).message);
    assert.equal(prod.headers.get("content-type"), "application/pdf");
    assert.equal(Buffer.from(await prod.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
    console.log("PASS production authenticated PDF generation with bundled fonts");
  }
  const data = await (await status(await api(viewer, current(REQUEST), "json", [...scopes, "evidence"]), 200)).json();
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.runs[0].definitionRevision, revision);
  assert.equal(data.runs[0].definitionState, "deleted-or-unlinked");
  assert.match(JSON.stringify(data), /Café/);
  assert.ok(!JSON.stringify(data).includes(secret) && !JSON.stringify(data).includes(file));
  await status(await api(owner, current(REQUEST), "junit"), 400);
  const suiteCase = await (await status(await api(viewer, { ...current(SUITE), casePosition: 2 }), 200)).json();
  assert.equal(suiteCase.runs[0].kind, "CASE");
  assert.deepEqual(suiteCase.runs[0].results.map((result) => result.name), ["Registration case 2"]);
  const junit = await (await status(await api(editor, current(SUITE), "junit"), 200)).text();
  assert.match(junit, /tests="24" failures="5" errors="5" skipped="9"/);
  assert.match(junit, /<skipped type="Cancelled"/);
  assert.ok(!junit.includes(secret));
  const cut = new Date().toISOString();
  await sql`INSERT INTO "TestRun" (id,"projectId",name,kind,status,"durationMs","startedAt","finishedAt")
    VALUES (${randomUUID()},${project},'Filtered row after cutoff','REQUEST','PASS',1,now(),${new Date(Date.now() + 60000).toISOString()})`;
  const filteredScope = { mode: "filtered", query: new URLSearchParams({ project, q: "Filtered row", sort: "oldest" }).toString(), cutoff: cut };
  const all = await (await status(await api(viewer, filteredScope), 200)).json();
  assert.equal(all.runs.length, 35);
  assert.equal(all.runs[0].name, "Filtered row 35");
  await status(await api(viewer, { ...filteredScope, query: "project=" + largeProject, cutoff: new Date().toISOString() }), 400);
  await status(await api(viewer, { ...filteredScope, query: filteredScope.query + "&page=1" }), 400);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(stamp));
  const range = { mode: "analytics", query: new URLSearchParams({ project, from: new Date(Date.now() - 2 * 86400000).toISOString(),
    to: new Date(Date.now() + 86400000).toISOString(), timezone: "America/New_York" }).toString() };
  const analytics = await (await status(await api(viewer, range), 200)).json();
  assert.equal(analytics.timeZone, "America/New_York");
  assert.ok(analytics.metrics.activity.some(({ label }) => label === today));
  assert.equal(analytics.metrics.total, 43);
  assert.equal(analytics.metrics.testCases, 25);
  for (const [name, id] of [["api", REQUEST], ["suite", SUITE], ["workflow", WORKFLOW], ["regression", REGRESSION], ["long", LONG]]) {
    await pdf(editor, name, current(id));
  }
  await pdf(editor, "optional-evidence", current(REQUEST), [...scopes, "evidence"]);
  await pdf(editor, "analytics", range);
  console.log("PASS live scope, viewer/editor access, chronological cutoff, case projection, redaction, six execution types and seven PDF files");

  await owner.goto(view("history"));
  const heading = owner.getByRole("heading", { name: "Execution History", exact: true });
  await heading.waitFor();
  await owner.getByRole("combobox", { name: "Project", exact: true }).selectOption(project);
  await b(owner, "Apply filters").click();
  await b(owner, "Product validation").waitFor();
  const divider = owner.getByRole("separator", { name: "Resize History panels" });
  assert.equal(await divider.getAttribute("aria-valuenow"), "600");
  await divider.press("ArrowRight");
  assert.equal(await divider.getAttribute("aria-valuenow"), "612");
  await divider.press("Enter");
  assert.equal(await divider.getAttribute("aria-valuenow"), "600");
  const exportHistory = b(owner, "Export History");
  await exportHistory.focus();
  await exportHistory.press("ArrowDown");
  await owner.getByRole("menuitem", { name: "PDF report" }).waitFor();
  await owner.keyboard.press("Escape");
  assert.equal(await exportHistory.evaluate((node) => node === document.activeElement), true);
  await exportHistory.click();
  await heading.click();
  await owner.getByRole("menu").waitFor({ state: "hidden" });
  await b(owner, "Product validation").click();
  const inspection = owner.getByRole("region", { name: "Execution details" });
  const dialog = await choose(owner, b(inspection, "Export current execution"), "PDF report");
  assert.equal(await dialog.getByRole("checkbox", { name: "Request and response evidence" }).isChecked(), false);
  await dialog.getByRole("checkbox", { name: "Request and response evidence" }).check();
  assert.equal(await dialog.getByRole("radio", { name: "JUnit XML" }).isDisabled(), true);
  await dialog.screenshot({ path: join(output, "workbench-config.png") });
  let attempted = 0;
  const simulate = async (route) => {
    attempted++;
    await new Promise((resolve) => setTimeout(resolve, 350));
    await route.fulfill({ status: 503, json: { message: "Fixture error. Try again." } });
  };
  await owner.route(reportUrl, simulate);
  await b(dialog, "Preview report").dblclick();
  await dialog.getByText("Fixture error. Try again.").waitFor();
  assert.equal(attempted, 1);
  await owner.unroute(reportUrl, simulate);
  const generated = owner.waitForResponse((res) => res.url() === reportUrl && res.ok());
  await b(dialog, "Preview report").click();
  await generated;
  const iframe = dialog.getByTitle("Generated PDF report", { exact: true });
  await iframe.waitFor();
  const previewHash = await iframe.evaluate(async (node) => {
    const bytes = await (await fetch(node.src)).arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  });
  const pdfDownload = owner.waitForEvent("download");
  await dialog.getByRole("link", { name: "Download PDF" }).click();
  assert.equal(createHash("sha256").update(await readFile(await (await pdfDownload).path())).digest("hex"), previewHash);
  await dialog.screenshot({ path: join(output, "workbench-preview.png") });
  await b(dialog, "Back").click();
  await owner.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await b(inspection, "Export current execution").evaluate((node) => node === document.activeElement), true);
  await owner.getByRole("checkbox", { name: "Select Product validation", exact: true }).check();
  await b(owner, "Next page").click();
  await owner.getByRole("checkbox", { name: "Select Filtered row 35", exact: true }).check();
  const selected = await choose(owner, exportHistory, "JSON data");
  assert.match(await selected.innerText(), /2 selected across History pages/);
  assert.equal(JSON.parse((await uiDownload(owner, selected)).toString()).runs.length, 2);
  const filtered = await choose(owner, exportHistory, "CSV spreadsheet");
  await filtered.getByLabel("Export scope").selectOption({ label: "All matching History filters" });
  const csv = (await uiDownload(owner, filtered)).toString("utf8");
  assert.ok(csv.startsWith("\uFEFF") && csv.trimEnd().split("\r\n").length === 43);

  await viewer.goto(view("analytics"));
  const metrics = await choose(viewer, b(viewer, "Export Analytics"), "CSV spreadsheet");
  await metrics.getByLabel("CSV dataset").selectOption({ label: "Daily activity and latency" });
  assert.equal(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await metrics.screenshot({ path: join(output, "workbench-narrow-dark.png") });
  assert.match((await uiDownload(viewer, metrics)).toString(), /Local date/);
  await owner.goto(view("analytics"));
  for (const theme of ["Dark", "Light", "System"]) {
    await owner.getByRole("button", { name: /^Theme:/ }).click();
    await owner.getByRole("menuitemradio", { name: theme, exact: true }).click();
    assert.equal(await owner.locator("html").getAttribute("data-theme"), theme === "System" ? null : theme.toLowerCase());
    if (theme === "Dark") await owner.setViewportSize({ width: 390, height: 900 });
    const config = await choose(owner, b(owner, "Export Analytics"), "JSON data");
    assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (theme === "Dark") await config.screenshot({ path: join(output, "workbench-explicit-dark.png") });
    if (theme === "System") await owner.emulateMedia({ colorScheme: "light" });
    await b(config, "Cancel").click();
    await owner.setViewportSize({ width: 1380, height: 900 });
  }
  console.log("PASS Chromium menu keyboard and outside dismissal, multi-page selection, filtered CSV, narrow Analytics, duplicate prevention, retry, PDF preview byte parity, download and focus restoration");

  await owner.goto(view("request"));
  await owner.locator(`#dp-resource-${saved}`).click();
  const sent = owner.waitForResponse((res) => res.url().endsWith("/api/playground/request") && res.ok());
  await b(owner, "Send").click();
  await sent;
  const tools = owner.getByRole("navigation", { name: "Request tools" });
  await b(tools, "Tests").click();
  await b(owner, "Generate Tests").click();
  const testRun = owner.waitForResponse((res) => res.url().endsWith("/api/playground/tests/run") && res.ok());
  await b(owner, "Run All Tests").click();
  const testData = await (await testRun).json();
  assert.ok(testData.runId);
  const tests = await choose(owner, b(owner, "Export current execution").first(), "JUnit report");
  assert.match((await uiDownload(owner, tests)).toString(), /<testsuite /);
  const testInspector = owner.getByRole("region", { name: "Test inspector" });
  const testCase = await choose(owner, b(testInspector, "Export current execution"), "JSON data");
  assert.equal(JSON.parse((await uiDownload(owner, testCase)).toString()).runs[0].kind, "CASE");
  await testInspector.getByRole("tab", { name: "Response assertions", exact: true }).click();
  await b(testInspector, "Add assertion").click();
  await testInspector.getByLabel("Expected HTTP status").fill("200");
  const assertionRun = owner.waitForResponse((res) => res.url().endsWith("/api/playground/tests/assert") && res.ok());
  await b(testInspector, "Run response assertions").click();
  assert.ok((await (await assertionRun).json()).runId);
  const assertionReport = await choose(owner, b(testInspector, "Export current execution"), "JUnit report");
  assert.match((await uiDownload(owner, assertionReport)).toString(), /value="ASSERTION"/);
  console.log("PASS Chromium Tests suite, selected case and standalone assertion exports");

  await b(tools, "Regression").click();
  await b(owner, "Capture baseline").click();
  const comparison = owner.waitForResponse((res) => res.url().endsWith("/api/playground/regression") && res.ok());
  await b(owner, "Run and compare").click();
  assert.ok((await (await comparison).json()).runId);
  const regression = await choose(owner, b(owner, "Export current execution"), "JSON data");
  assert.equal(JSON.parse((await uiDownload(owner, regression)).toString()).runs[0].kind, "REGRESSION");
  console.log("PASS Chromium Regression result export");

  await owner.goto(view("chains"));
  await b(owner, "Load Sandbox Example").click();
  const chain = owner.waitForResponse((res) => res.url().endsWith("/api/playground/workflows/run") && res.ok());
  await b(owner, "Run chain").click();
  assert.ok((await (await chain).json()).runId);
  const workflow = await choose(owner, b(owner, "Export current execution"), "CSV spreadsheet");
  await workflow.getByLabel("CSV dataset").selectOption({ label: "Workflow steps" });
  assert.match((await uiDownload(owner, workflow)).toString(), /Variables extracted/);
  console.log("PASS Chromium Workflow result export");
} finally {
  try { await browser?.close(); }
  finally {
    if (seeded) {
      await sql.transaction([
        sql`DELETE FROM "Workspace" WHERE id IN (${workspace}::uuid,${foreignWorkspace}::uuid)`,
        ...people.map(({ id }) => sql`DELETE FROM "User" WHERE id=${id}::uuid AND email=${"report-fixture-" + id + "@example.test"}`),
      ]);
      const [remaining] = await sql`SELECT COUNT(*)::int AS count FROM "Project" WHERE id IN (${project}::uuid,${foreignProject}::uuid,${largeProject}::uuid)`;
      assert.equal(remaining.count, 0);
      console.log("PASS targeted disposable database cleanup");
    }
  }
}
