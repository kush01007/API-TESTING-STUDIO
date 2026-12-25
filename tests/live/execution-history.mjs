/** Purpose: Verifies unified history and analytics with Chromium, loopback requests and disposable Neon rows. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const origin = "http://127.0.0.1:3000";
const target = "http://127.0.0.1:4000/api/products";
const endpoint = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
const direct = new URL(process.env.DIRECT_URL);
const pooled = new URL(process.env.DATABASE_URL);
assert.ok(direct.hostname === endpoint && pooled.hostname.replace("-pooler.", ".") === endpoint && direct.pathname === pooled.pathname);
assert.ok((await fetch(origin + "/design-preview")).ok && (await fetch(target)).ok, "Start the Workbench and local sandbox");
const sql = neon(direct.href);
const require = createRequire(import.meta.url);
const { chromium } = await import(pathToFileURL(require.resolve(process.env.STUDIO_PLAYWRIGHT_MODULE || "playwright")).href);
const ids = Array.from({ length: 10 }, () => randomUUID());
const [owner, viewer, editor, workspace, otherWorkspace, project, metricsProject, otherProject, request, otherRun] = ids;
const people = [owner, viewer, editor].map((id) => ({ id, email: `execution-history-${id}@example.test`, token: randomBytes(32).toString("base64url") }));
const output = join(tmpdir(), "api-studio-execution-history");
const body = { method: "GET", url: target };
const generation = { request: body, successStatus: 200, fields: [] };
const assertions = [{ type: "status", expected: 200 }, { type: "type", expected: "object" }];
let browser;

const button = (root, name) => root.getByRole("button", { name, exact: true });
const url = (view, scope = project) => `${origin}/?${new URLSearchParams({ workspace, project: scope, view })}`;
const track = (id = randomUUID()) => ({ "x-studio-execution": id, "x-studio-history-project": project, "x-studio-history-request": request });
function api(page, path, data, method = data ? "POST" : "GET", headers = {}, selected = workspace) {
  return page.request.fetch(origin + "/api/" + path, { method, data, headers: { origin, "x-studio-request": "1", "x-studio-workspace": selected, ...headers } });
}
async function expectStatus(response, status) {
  assert.equal(response.status(), status, (await response.json()).message ?? new URL(response.url()).pathname);
  return response.json();
}
async function browserPage(person, width = 1366, colorScheme = "light") {
  const context = await browser.newContext({ viewport: { width, height: 870 }, colorScheme, timezoneId: "America/New_York" });
  await context.addCookies([{ name: "studio-session", value: person.token, url: origin, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(14000);
  return page;
}

try {
  await mkdir(output, { recursive: true });
  await sql.transaction([
    ...people.map(({ id, email }) => sql`insert into "User" ("id","email","name","passwordHash","emailVerifiedAt","updatedAt")
      values (${id},${email},'Disposable history user','fixture-no-password-login',now(),now())`),
    sql`insert into "Workspace" ("id","name","type","updatedAt") values
      (${workspace},'Execution history fixture','TEAM',now()),(${otherWorkspace},'Isolation fixture','TEAM',now())`,
    sql`insert into "WorkspaceMember" ("workspaceId","userId","role") values
      (${workspace},${owner},'OWNER'),(${workspace},${viewer},'VIEWER'),(${workspace},${editor},'EDITOR'),(${otherWorkspace},${viewer},'OWNER')`,
    sql`insert into "Project" ("id","workspaceId","name","updatedAt") values
      (${project},${workspace},'Execution fixtures',now()),(${metricsProject},${workspace},'Metric fixtures',now()),(${otherProject},${otherWorkspace},'Unrelated execution fixtures',now())`,
    sql`insert into "SavedRequest" ("id","projectId","name","method","url","timeoutMs","config","updatedAt")
      values (${request},${project},'Products history fixture','GET',${target},10000,'{"headers":[],"queries":[],"auth":{"type":"none"}}'::jsonb,now())`,
    sql`insert into "TestRun" ("id","projectId","name","kind","status","durationMs") values (${otherRun},${otherProject},'Unrelated run','REQUEST','PASS',12)`,
    ...people.map(({ id, token }) => sql`insert into "Session" ("id","userId","tokenHash","expiresAt") values
      (${randomUUID()},${id},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`),
  ]);
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const page = await browserPage(people[0]);
  const readOnly = await browserPage(people[1], 390, "dark");
  const editorPage = await browserPage(people[2]);
  await page.goto(url("request"));
  await page.locator(`#dp-resource-${request}`).click();
  const sent = page.waitForResponse((response) => response.url().endsWith("/api/playground/request") && response.status() === 200);
  await button(page, "Send").click();
  const original = await (await sent).json();
  assert.ok(original.runId && original.captureReceipt);
  const archived = await expectStatus(await api(page, `workspace/history?id=${original.runId}`), 200);
  assert.equal(archived.request.id, request);
  assert.equal(archived.evidence.execution.statusCode, 200);
  assert.equal(archived.canReplay, true);
  assert.ok(!Object.hasOwn(archived, "replay"));
  assert.match(archived.configurationDigest, /^[a-f\d]{64}$/);
  await sql`update "SavedRequest" set "url"='http://127.0.0.1:4000/api/regression/product',"updatedAt"=now() where "id"=${request} and "projectId"=${project}`;
  await page.getByRole("navigation", { name: "Studio navigation" }).getByRole("button", { name: "History", exact: true }).click();
  const executions = page.getByRole("region", { name: "Execution list" });
  const inspector = page.getByRole("region", { name: "Execution details" });
  await button(executions, "Products history fixture").click();
  await inspector.getByText("Executed by", { exact: true }).waitFor();
  await button(inspector, "Rerun historical configuration").click();
  const rerun = page.waitForResponse((response) => response.url().endsWith("/api/playground/history/rerun"));
  await button(page.getByRole("dialog"), "Run historical configuration").click();
  const replay = await (await rerun).json();
  assert.ok(replay.runId && replay.runId !== original.runId);
  const copy = await expectStatus(await api(page, `workspace/history?id=${replay.runId}`), 200);
  assert.equal(copy.parentRunId, original.runId);
  assert.equal(copy.target, target);
  await page.reload();
  await page.getByRole("heading", { name: "Execution History", exact: true }).waitFor();
  console.log("PASS Chromium history persistence, redacted evidence, and historical replay after editing the saved definition");

  const secret = randomBytes(18).toString("hex");
  const env = await expectStatus(await api(page, "workspace/environments", { projectId: project, name: "History variables",
    variables: [{ name: "apiToken", type: "secret", enabled: true, value: secret }] }), 201);
  const environmentHeaders = { "x-studio-environment": env.id, "x-studio-project": project };
  const secretBody = { ...body, auth: { type: "bearer", token: "{{apiToken}}" } };
  const assertion = await expectStatus(await api(page, "playground/tests/assert", { request: secretBody, assertions }, "POST", { ...track(), ...environmentHeaders }), 200);
  const generated = await expectStatus(await api(page, "playground/tests/run", { config: generation }, "POST", track()), 200);
  const single = await expectStatus(await api(page, "playground/tests/run", { config: generation, testId: "valid-request" }, "POST", track()), 200);
  const chain = await expectStatus(await api(page, "playground/workflows/run", { timeoutMs: 4000,
    steps: [{ id: "one", name: "Products", request: body, assertions }] }, "POST", track()), 200);
  const { captureReceipt, ...snapshot } = original;
  delete snapshot.runId;
  delete snapshot.executed;
  const baseline = await expectStatus(await api(page, "playground/regression", {
    projectId: project, request: body, snapshot, receipt: captureReceipt,
    options: { ignoredPaths: [], compareValues: true, toleranceMs: 100, tolerancePercent: 20 },
  }, "POST", track()), 200);
  for (const [kind, result] of [["ASSERTION", assertion], ["SUITE", generated], ["CASE", single], ["WORKFLOW", chain], ["REGRESSION", baseline]]) {
    assert.ok(result.runId, kind);
    const saved = await expectStatus(await api(page, `workspace/history?id=${result.runId}`), 200);
    assert.equal(saved.kind, kind);
    assert.ok(!JSON.stringify(saved).includes(secret));
    assert.equal(Object.hasOwn(saved, "replay"), false);
  }
  const [raw] = await sql`select replay::text,evidence::text from "TestRun" where "id"=${assertion.runId} and "projectId"=${project}`;
  assert.match(raw.replay, /apiToken/);
  assert.ok(!JSON.stringify(raw).includes(secret));
  const environmentFilter = await expectStatus(await api(page, `workspace/history?environment=${env.id}&project=${project}`), 200);
  assert.deepEqual(environmentFilter.items.map(({ id }) => id), [assertion.runId]);
  console.log("PASS live persistence for requests, suites, cases, assertions, workflows and regression, with credential and environment checks");

  const manual = { name: "Manual products check", request: body, assertions };
  const suite = await expectStatus(await api(page, "workspace/automation/suites", { projectId: project, name: "Saved manual suite",
    definition: { requestId: request, cases: [manual] } }), 201);
  const saved = await expectStatus(await api(page, "playground/tests/run", { saved: { id: suite.id, projectId: project, revision: suite.revision } }, "POST", track()), 200);
  const updated = await expectStatus(await api(page, "workspace/automation/suites", { projectId: project, id: suite.id, revision: suite.revision,
    name: "Saved manual suite", definition: { requestId: request, cases: [{ ...manual, assertions: [{ type: "status", expected: 201 }] }] } }), 201);
  assert.notEqual(updated.revision, suite.revision);
  for (const [kind, outcome] of [["ASSERTION", assertion], ["SUITE", saved], ["CASE", single], ["WORKFLOW", chain], ["REGRESSION", baseline]]) {
    const replay = await expectStatus(await api(page, "playground/history/rerun", { id: outcome.runId }, "POST", track()), 200);
    const details = await expectStatus(await api(page, `workspace/history?id=${replay.runId}`), 200);
    assert.equal(details.parentRunId, outcome.runId);
    assert.equal(details.kind, kind);
    assert.equal(details.status, "PASS");
    if (kind === "SUITE") {
      assert.equal(details.definitionRevision, suite.revision);
      assert.equal(details.suite.revision, updated.revision);
      assert.equal(details.suite.id, suite.id);
    }
  }
  console.log("PASS archived reruns for assertions, saved manual suites, cases, workflows and regression");

  const key = randomUUID();
  await expectStatus(await api(page, "playground/cancel", { id: key }), 202);
  const cancelled = await expectStatus(await api(page, "playground/request", body, "POST", track(key)), 200);
  assert.equal(cancelled.kind, "cancelled");
  assert.equal((await expectStatus(await api(page, `workspace/history?id=${cancelled.runId}`), 200)).status, "CANCELLED");
  const invalid = await expectStatus(await api(page, "playground/request", { ...body, method: "INVALID" }, "POST", track()), 400);
  assert.equal((await expectStatus(await api(page, `workspace/history?id=${invalid.runId}`), 200)).status, "ERROR");
  const duplicate = track();
  const outcomes = await Promise.all([api(page, "playground/request", body, "POST", duplicate), api(page, "playground/request", body, "POST", duplicate)]);
  assert.deepEqual(outcomes.map((response) => response.status()).sort(), [200, 409]);
  const [once] = await sql`select count(*)::int as count from "TestRun" where "executionKey"=${duplicate["x-studio-execution"]} and "projectId"=${project}`;
  assert.equal(once.count, 1);
  assert.equal((await api(readOnly, `workspace/history?id=${original.runId}`)).status(), 200);
  assert.equal((await api(readOnly, "workspace/history", { mode: "selected", ids: [original.runId] }, "DELETE")).status(), 403);
  assert.equal((await api(readOnly, "playground/history/rerun", { id: original.runId }, "POST", track())).status(), 403);
  assert.equal((await api(page, `workspace/history?id=${otherRun}`)).status(), 404);
  assert.equal((await api(page, `workspace/history?project=${otherProject}`)).status(), 200);
  assert.equal((await api(page, "workspace/history", { mode: "selected", ids: [original.runId, otherRun] }, "DELETE")).status(), 404);
  assert.equal((await api(page, `workspace/history?id=${original.runId}`)).status(), 200);
  console.log("PASS cancellation, validation failure, duplicate-write protection, workspace isolation and viewer denial");

  const times = ["2026-11-01T04:05:00Z", "2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z", "2026-11-02T04:55:00Z", "2026-11-02T05:00:00Z"];
  const samples = [
    ["REQUEST", "PASS", 200, 10], ["REQUEST", "FAIL", 500, 30], ["REQUEST", "ERROR", null, null],
    ["REQUEST", "CANCELLED", null, null], ["REQUEST", "PASS", 200, 100],
  ];
  await sql.transaction([
    ...samples.map(([kind, status, code, ms], index) => sql`insert into "TestRun" ("id","projectId","name","kind","status","startedAt","finishedAt","durationMs","responseDurationMs","httpStatus","method","target","caseCount","assertionCount","assertionsPassed")
      values (${randomUUID()},${metricsProject},'Known dataset',${kind}::"RunKind",${status}::"ResultStatus",${times[index]}::timestamp,${times[index]}::timestamp,${ms ?? 5},${ms},${code},'GET',${target},0,2,1)`),
    ...Array.from({ length: 33 }, (_, i) => sql`insert into "TestRun" ("id","projectId","name","kind","status","startedAt","durationMs")
      values (${randomUUID()},${metricsProject},${"Pagination " + i},'SUITE','PASS','2026-11-20T14:00:00Z'::timestamp,${i})`),
  ]);
  const range = new URLSearchParams({ project: metricsProject, from: "2026-11-01T04:00:00.000Z", to: "2026-11-02T05:00:00.000Z", timezone: "America/New_York" });
  const metrics = await expectStatus(await api(page, "workspace/analytics?" + range), 200);
  assert.equal(metrics.total, 4);
  assert.equal(metrics.passed, 1);
  assert.equal(metrics.failed, 1);
  assert.equal(metrics.errors, 1);
  assert.equal(metrics.cancelled, 1);
  assert.equal(metrics.average, 20);
  assert.equal(metrics.median, 20);
  assert.equal(metrics.p95, 29);
  assert.equal(metrics.successRate, 1 / 3);
  assert.equal(metrics.assertionPassRate, 0.5);
  assert.deepEqual(metrics.activity.map(({ label, count }) => [label, count]), [["2026-11-01", 4]]);
  assert.equal(metrics.slowest[0].count, 2);
  range.set("from", "2026-12-01T05:00:00.000Z"); range.set("to", "2026-12-02T05:00:00.000Z");
  const empty = await expectStatus(await api(page, "workspace/analytics?" + range), 200);
  assert.equal(empty.total, 0);
  assert.equal(empty.successRate, null);
  assert.equal(empty.assertionPassRate, null);
  assert.equal(empty.p95, null);
  const query = `project=${metricsProject}&kind=SUITE&q=Pagination&sort=slowest`;
  const first = await expectStatus(await api(page, "workspace/history?" + query), 200);
  const second = await expectStatus(await api(page, "workspace/history?" + query + "&page=2"), 200);
  assert.equal(first.items.length, 30);
  assert.equal(second.items.length, 3);
  assert.equal(first.items[0].durationMs, 32);
  assert.equal(second.items.at(-1).durationMs, 0);
  assert.ok(first.hasMore && !second.hasMore);
  console.log("PASS known analytics, DST boundaries, empty denominators, search, sorting and server pagination");

  for (const [width, scheme] of [[1366, "light"], [1366, "dark"], [390, "light"], [390, "dark"]]) {
    const visual = await browserPage(people[0], width, scheme);
    await visual.goto(url("history"));
    await visual.getByRole("heading", { name: "Execution History", exact: true }).waitFor();
    const list = visual.getByRole("region", { name: "Execution list" });
    await visual.getByLabel("Execution type").selectOption("ASSERTION");
    await button(visual, "Apply filters").click();
    const assertionRow = list.getByRole("row").filter({ hasText: "Response assertions" }).first();
    await assertionRow.getByRole("button", { name: "Products history fixture", exact: true }).click();
    await visual.getByRole("region", { name: "Execution details" }).getByText("2 of 2 passed", { exact: true }).waitFor();
    assert.equal(await visual.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await visual.screenshot({ path: join(output, `history-${width}-${scheme}.png`) });
    await visual.goto(url("analytics", metricsProject));
    await visual.getByRole("heading", { name: "Execution Analytics", exact: true }).waitFor();
    await visual.getByRole("combobox", { name: "Date range", exact: true }).selectOption("custom");
    await visual.getByLabel("From", { exact: true }).fill("2026-11-01");
    await visual.getByLabel("Through", { exact: true }).fill("2026-11-01");
    await button(visual, "Apply range").click();
    await visual.getByRole("heading", { name: "Response-time trends", exact: true }).waitFor();
    assert.equal(await visual.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    assert.ok(await visual.locator(".dp-analytics-page").evaluate((page) => page.parentElement.scrollWidth - page.parentElement.clientWidth <= 1));
    await visual.screenshot({ path: join(output, `analytics-${width}-${scheme}.png`) });
    await visual.context().close();
  }
  console.log("PASS desktop and narrow Chromium History and Analytics in Light and Dark");

  await editorPage.goto(url("history"));
  const editorList = editorPage.getByRole("region", { name: "Execution list" });
  await editorPage.getByLabel("Execution type").selectOption("CASE");
  await button(editorPage, "Apply filters").click();
  const row = editorList.getByRole("row").filter({ hasText: "Test case" }).first();
  await row.getByRole("checkbox").check();
  await button(editorList, "Delete selected").click();
  await button(editorPage.getByRole("dialog"), "Delete history").click();
  await editorPage.getByText("Removed 1 execution.", { exact: true }).waitFor();
  const late = randomUUID();
  await sql`insert into "TestRun" ("id","projectId","name","kind","status","startedAt","finishedAt","durationMs")
    values (${late},${metricsProject},'Pagination late','SUITE','PASS',clock_timestamp(),clock_timestamp(),100)`;
  const deletion = await expectStatus(await api(page, "workspace/history", { mode: "filtered", confirmed: true, query, cutoff: first.cutoff }, "DELETE"), 200);
  assert.equal(deletion.deleted, 33);
  assert.equal((await api(page, `workspace/history?id=${late}`)).status(), 200);
  const [existing] = await sql`select count(*)::int as count from "SavedRequest" where "id"=${request} and "projectId"=${project}`;
  assert.equal(existing.count, 1);
  await sql`delete from "SavedRequest" where "id"=${request} and "projectId"=${project}`;
  assert.equal((await expectStatus(await api(page, `workspace/history?id=${original.runId}`), 200)).request, null);
  console.log("PASS editor deletion, filtered cutoff, records newer than the cutoff, and evidence after definition deletion");
} finally {
  try { await browser?.close(); }
  finally {
    await sql.transaction([
      sql`delete from "Workspace" where ("id"=${workspace} and "name"='Execution history fixture') or ("id"=${otherWorkspace} and "name"='Isolation fixture')`,
      ...people.map(({ id, email }) => sql`delete from "User" where "id"=${id} and "email"=${email}`),
    ]);
    const [remaining] = await sql`select (select count(*) from "Workspace" where "id" in (${workspace},${otherWorkspace}))::int
      + (select count(*) from "User" where "id" in (${owner},${viewer},${editor}))::int as count`;
    assert.equal(remaining.count, 0);
    console.log("PASS removed only the disposable execution history workspaces and accounts");
  }
}
