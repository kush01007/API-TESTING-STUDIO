/** Purpose: Exercises coverage, diagnosis, permissions and review with disposable project evidence. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const host = process.env.STUDIO_NEON_VERIFY_HOST;
assert.ok(host && host.endsWith(".neon.tech"));
const direct = new URL(process.env.DIRECT_URL), pool = new URL(process.env.DATABASE_URL);
assert.equal(direct.hostname, host);
assert.equal(pool.hostname.replace("-pooler.", "."), host);
assert.equal(direct.pathname, pool.pathname);
const sql = neon(direct.href);
const [actor, workspace, project, otherProject] = Array.from({ length: 4 }, randomUUID);
const viewer = randomUUID(), viewerToken = randomBytes(32).toString("base64url");
const token = randomBytes(32).toString("base64url");
const origin = "http://127.0.0.1:32256";
const queryOnly = process.env.STUDIO_COVERAGE_QUERY_ONLY === "true";

let browser, seeded = false;
try {
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${actor},${`assistant-${actor}@example.test`},'Assistant fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${actor},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'First team','TEAM',now())`,
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${viewer},${"viewer-"+viewer+"@example.test"},'Viewer fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${viewer},${createHash("sha256").update(viewerToken).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${viewer},'VIEWER')`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${actor},'OWNER')`,
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'Team project',now()),(${otherProject},${workspace},'Different project',now())`,


  ]);
  seeded = true;
  if (!queryOnly) {
    const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
    browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
    const context = await browser.newContext({ viewport: { width: 1360, height: 768 }, colorScheme: "light" });
    const page = await context.newPage();
    page.setDefaultTimeout(35000);
    await page.routeWebSocket(/\/_next\/webpack-hmr/, () => {});
    page.on("response", (response) => {
      if (response.status() >= 400 && response.url().includes("/api/workspace/")) console.log(new URL(response.url()).pathname, response.status());
    });
    await context.addCookies([{ url: origin, name: "studio-session", value: token, httpOnly: true }]);
  }
  const request = randomUUID(), suite = randomUUID(), run = randomUUID(), previous = randomUUID();
  const now = new Date(), revision = now.toISOString();
  const config = { headers: [], queries: [], auth: { type: "none" }, needsSecrets: false };
  const url = "https://example.test/coverage";
  const definition = { id: "manual-1", name: "Status check", request: { method: "GET", url }, assertions: [{ type: "status", expected: 200 }] };
  const result = { request: definition.request, response: { kind: "response", statusCode: 404, headers: [], durationMs: 30, body: { error: "missing" } },
    assertionResults: [{ type: "status", expected: 200, actual: 404, passed: false, message: "Expected 200, received 404" }] };
  await sql.transaction([
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES
      (${request},${project},'Coverage fixture','GET',${url},10000,${JSON.stringify(config)},${revision}),
      (${randomUUID()},${project},'Uncovered','POST','https://example.test/orders',10000,${JSON.stringify(config)},${revision})`,
    sql`INSERT INTO "TestSuite" (id,"projectId","requestId",name,"updatedAt") VALUES (${suite},${project},${request},'Coverage checks',${revision})`,
    sql`INSERT INTO "TestCase" (id,"suiteId",position,name,definition,"updatedAt") VALUES
      (${randomUUID()},${suite},0,'Status check',${JSON.stringify(definition)},${revision})`,
    sql`INSERT INTO "TestRun" (id,"projectId","requestId","suiteId",kind,status,"durationMs","startedAt","definitionRevision","configurationDigest",name,method,target)
      VALUES (${run},${project},${request},${suite},'SUITE','FAIL',30,now(),${revision},'fixture','Coverage checks','GET',${url}),
      (${previous},${project},${request},${suite},'SUITE','PASS',20,now()-interval '1 minute',${revision},'fixture','Coverage checks','GET',${url})`,
    sql`INSERT INTO "TestResult" (id,"runId",position,name,status,"httpStatus","durationMs",details) VALUES
      (${randomUUID()},${run},0,'Status check','FAIL',404,30,${JSON.stringify(result)}),
      (${randomUUID()},${previous},0,'Status check','PASS',200,20,${JSON.stringify({ ...result, response: { ...result.response, statusCode: 200, body: { ok: true } },
        assertionResults: [{ ...result.assertionResults[0], actual: 200, passed: true, message: "Expected 200, received 200" }] })})`,
  ]);
  const query = new URLSearchParams({ project, from: new Date(Date.now()-86400000).toISOString(), to: new Date(Date.now()+86400000).toISOString() });
  if (queryOnly) {
    const [sample] = await sql`SELECT r."definitionRevision", to_char(s."updatedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS revision
      FROM "TestRun" r JOIN "TestSuite" s ON s.id=r."suiteId" WHERE r.id=${run} AND r."projectId"=${project}`;
    assert.equal(sample.definitionRevision, sample.revision);
    const { workspaceDb } = await import("../../src/lib/db.ts");
    const { coverageDashboard, coverageScope } = await import("../../src/services/coverage.ts");
    const db = workspaceDb();
    try {
      const scope = coverageScope(query);
      const data = await db.$transaction((tx) => coverageDashboard(tx, workspace, { ...scope, from: new Date(Date.now() + 1000) }));
      const endpoint = data.endpoints.find((item) => item.key === "GET /coverage");
      assert.equal(endpoint.notRun, 1);
      assert.equal(endpoint.neverRun, 0);
      console.log("PASS current revision has retained evidence outside the selected window.");
    } finally { await db.$disconnect(); }
  } else {
    const page = browser.contexts()[0].pages()[0];
    const button = (name) => page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    const api = (user, params, payload) => fetch(origin + "/api/workspace/coverage?" + params, {
      method: payload ? "POST" : "GET", headers: { origin, cookie: "studio-session=" + user, "x-studio-workspace": workspace, "x-studio-request": "1", "content-type": "application/json" },
      body: payload && JSON.stringify(payload),
    });
    const response = await api(viewerToken, query);
    assert.equal(response.status, 200);
    const dashboard = await response.json();
    assert.equal(dashboard.endpoints.length, 2);
    assert.equal(dashboard.groups[0].prior.id, previous);
    assert.equal((await api(viewerToken, query, { projectId: project, requestId: request, action: "preview" })).status, 403);
    assert.equal((await api(token, new URLSearchParams({ project: otherProject, run }))).status, 404);
    console.log("PASS scoped coverage, viewer and cross-project permissions, prior passing sample.");
    await page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view: "analytics" }), { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Coverage", exact: true }).click();
    await page.getByText("GET /coverage", { exact: true }).waitFor();
    await page.getByLabel("Coverage method").selectOption("POST");
    await page.getByLabel("Coverage status").selectOption("Untested");
    await page.getByLabel("Coverage environment").selectOption("none");
    await page.getByLabel("Analytics execution source").selectOption("WEB");
    await page.getByText("POST /orders", { exact: true }).click();
    await button("Generate Missing Tests").click();
    await button("Review tests").click();
    await dialog.getByLabel("Suite name").fill("Coverage review");
    await button("Save test suite").click();
    await page.getByText("No matching endpoints", { exact: true }).waitFor();
    assert.equal((await sql`SELECT count(*)::int AS count FROM "TestSuite" WHERE "projectId"=${project}::uuid`)[0].count, 2);
    console.log("PASS coverage filters, endpoint inspection, deterministic review and native save.");
    await button("Clear filters").click();
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme });
      for (const width of [390, 1360]) {
        await page.setViewportSize({ width, height: 830 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      }
    }
    await page.getByText(/Status mismatch/).first().click();
    await button("Open execution").click();
    await page.getByRole("tab", { name: "Diagnosis", exact: true }).click();
    await page.getByText("The response status differed from the expected status.").waitFor();
    await page.getByRole("button", { name: /Previous pass/ }).waitFor();
    await button("Analyze with AI").click();
    await page.locator("#dp-assistant-message").waitFor();
    assert.match(await page.locator("#dp-assistant-message").inputValue(), /Explain the observed failure/);
    console.log("PASS failure diagnosis, prior comparison, AI entry and responsive themes.");
    for (const format of ["json", "csv", "pdf"]) {
      const report = await api(token, query + "&format=" + format);
      assert.equal(report.status, 200);
      assert.ok((await report.arrayBuffer()).byteLength > 100);
    }
    console.log("PASS CSV, JSON and PDF reports.");
  }
} catch (error) {
  console.error(error.message.slice(0, 400), error.stack?.split("\n").find((line) => line.includes("coverage.mjs:")));
  throw error;
} finally {
  await browser?.close();
  if (seeded) {
    await sql.transaction([
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
      sql`DELETE FROM "User" WHERE id IN (${actor}::uuid,${viewer}::uuid)`,
    ]);
    assert.equal((await sql`SELECT count(*)::int AS count FROM "Workspace" WHERE id=${workspace}::uuid`)[0].count, 0);
    console.log("Disposable workspace fixtures removed.");
  }
}
