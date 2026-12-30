/** Purpose: Exercises native contract review and retained evidence in a disposable development project. */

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
const integration = process.env.STUDIO_CONTRACT_HISTORY_ONLY === "true";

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
  if (!integration) {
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
  const request = randomUUID(), run = randomUUID();
  const url = "https://example.test/users";
  const config = { headers: [], queries: [], auth: { type: "none" }, needsSecrets: false };
  const evidence = { request: { method: "GET", url }, response: { kind: "response", statusCode: 200,
    headers: [["Content-Type", "application/json"]], durationMs: 10, body: { name: "Ada" } } };
  await sql.transaction([
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES
      (${request},${project},'User lookup','GET',${url},10000,${JSON.stringify(config)},now())`,
    sql`INSERT INTO "TestRun" (id,"projectId","requestId",kind,status,"durationMs","startedAt",name,method,target,"httpStatus",evidence)
      VALUES (${run},${project},${request},'REQUEST','PASS',10,now(),'User lookup','GET',${url},200,${JSON.stringify(evidence)})`,
  ]);
  const spec = (type) => JSON.stringify({ openapi: "3.1.0", info: { title: "Users", version: "1" },
    paths: { "/users": { get: { responses: { "200": { description: "OK", content: {
      "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type } } } },
    } } } } } } });
  if (integration) {
    const { workspaceDb } = await import("../../src/lib/db.ts");
    const { contractImport, contractCatalog, contractDetail, updateContract, contractGates } = await import("../../src/services/contracts.ts");
    const { writeExecutionHistory } = await import("../../src/services/execution-history.ts");
    const { coverageDashboard, runDiagnosis } = await import("../../src/services/coverage.ts");
    const { parseContract } = await import("../../src/lib/imports/contract.ts");
    const { ciJUnit } = await import("../../src/services/ci-report.ts");
    const db = workspaceDb();
    const access = { id: workspace, userId: actor, role: "OWNER" };
    const tx = (callback) => db.$transaction(callback, { timeout: 15000 });
    try {
      const { id } = await tx((client) => contractImport(client, access, project, { action: "import", name: "Users", label: "Original" },
        parseContract(spec("number"), "json"), { source: "fixture" }));
      const change = async (body) => {
        const { updatedAt } = await db.apiContract.findFirstOrThrow({ where: { id, projectId: project } });
        return tx((client) => updateContract(client, access, project, { contract: id, revision: updatedAt.toISOString(), version: 1, ...body }));
      };
      await change({ action: "approve", from: 1, to: 1 });
      await change({ action: "link", requestId: request, operation: "GET /users" });
      await change({ action: "policy", mode: "enforce", failBreaking: true, failViolation: true });
      const scope = { actor: { workspaceId: workspace, userId: actor }, projectId: project, requestId: request };
      for (const kind of ["REQUEST", "ASSERTION", "SUITE", "CASE", "WORKFLOW", "REGRESSION"]) {
        const source = { SUITE: "CLI", CASE: "GITHUB", WORKFLOW: "SCHEDULED" }[kind];
        const job = source && { source, id: randomUUID(), workspaceOwned: false };
        const runScope = { ...scope, startedAt: new Date(), ci: job };
        const single = kind === "REQUEST" || kind === "REGRESSION";
        const cases = single ? undefined : [{ position: 0, name: "Check", status: "PASS", durationMs: 10, assertions: [], details: evidence, response: evidence.response }];
        const runId = await tx((client) => writeExecutionHistory(runScope, { kind, status: "PASS", durationMs: 10, ...evidence, evidence, cases }, client));
        const saved = await db.testRun.findFirstOrThrow({ where: { id: runId, projectId: project }, include: { contractChecks: true, results: true } });
        assert.equal(saved.status, "FAIL");
        assert.equal(saved.contractChecks[0].status, "Violation");
        if (!single) assert.equal(saved.results[0].status, "FAIL");
        const detail = await runDiagnosis(db, workspace, project, runId);
        assert.equal(detail.cases[0].diagnosis.category, "Contract violation");
        if (source === "CLI") assert.match(ciJUnit({ id: runId, projectId: project, state: "FAILED", result: { contracts: saved.contractChecks },
          createdAt: new Date(), startedAt: new Date(), finishedAt: new Date() }), /Contract · GET \/users/);
      }
      const [item] = await contractCatalog(db, workspace, project);
      assert.equal(item.violations, 6);
      const details = await contractDetail(db, workspace, project, id, new URLSearchParams());
      assert.equal(details.checks.length, 6);
      const coverage = await coverageDashboard(db, workspace, { projectId: project, from: new Date(Date.now() - 86400000),
        to: new Date(Date.now() + 86400000), timeZone: "UTC", environment: null });
      assert.equal(coverage.coverage[0].validated, 1);
      assert.equal(coverage.endpoints.length, 1);
      const changed = await tx((client) => contractImport(client, access, project, { action: "import", name: "Users", label: "Changed", contract: id,
        revision: item.updatedAt }, parseContract(spec("string"), "json"), { source: "fixture" }));
      assert.equal(changed.number, 2);
      assert.equal((await contractGates(db, workspace, project, false))[0].breaking, 1);
      console.log("PASS controlled execution history, six run types, diagnosis, coverage, CI gates and JUnit.");
    } finally { await db.$disconnect(); }
  } else {
    const page = browser.contexts()[0].pages()[0];
    const button = (name) => page.getByRole("button", { name, exact: true });
    const tab = (name) => page.getByRole("tab", { name, exact: true });
    const api = (user, params, payload) => fetch(origin + "/api/workspace/contracts?" + params, {
      method: payload ? "POST" : "GET", headers: { origin, cookie: "studio-session=" + user, "x-studio-workspace": workspace,
        "x-studio-request": "1", "content-type": "application/json" }, body: payload && JSON.stringify(payload),
    });
    const query = new URLSearchParams({ project });
    assert.equal((await api(viewerToken, query, { projectId: project, action: "preview", format: "json", source: spec("string") })).status, 403);
    await page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view: "tests" }), { waitUntil: "domcontentloaded" });
    await button("Contracts").click();
    await button("Import contract").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Contract name").fill("Users API");
    async function save(label, type) {
      await dialog.getByLabel("Version label").fill(label);
      await dialog.getByLabel("OpenAPI specification").fill(spec(type));
      await button("Validate specification").click();
      await button("Save version").click();
      await tab("Overview").waitFor();
    }
    await save("Original", "string");
    await button("Review for approval").click();
    await button("Approve baseline v1").click();
    await page.getByText("Baseline v1", { exact: true }).first().waitFor();
    await tab("Operations").click();
    await page.getByLabel("Saved request").selectOption(request);
    await button("Link request").click();
    await button("Unlink request").waitFor();
    await button("Generate tests").click();
    await button("Review tests").click();
    await dialog.getByLabel("Suite name").fill("Contract checks");
    await button("Save test suite").click();
    await page.getByText("Saved test suites", { exact: false }).first().waitFor();
    assert.equal((await sql`SELECT count(*)::int AS count FROM "TestSuite" WHERE "projectId"=${project}`)[0].count, 1);
    await button("Contracts").click();
    await button("Users API").click();
    await tab("Overview").waitFor();
    console.log("PASS import, baseline approval, request linking and viewer denial.");
    await button("Import version").click();
    await save("Changed", "number");
    await tab("Compare").click();
    await page.getByText(/Breaking 1/).waitFor();
    await page.locator(".dp-contract-change summary").first().click();
    await page.getByText("Affected resources", { exact: true }).click();
    await button("Request · User lookup").waitFor();
    assert.ok(await button("Approve baseline v2").isDisabled());
    await button("Acknowledge changes").click();
    await page.getByText("Acknowledged", { exact: true }).waitFor();
    await button("Approve baseline v2").click();
    await page.getByText("Baseline v2", { exact: true }).waitFor();
    await tab("Validation").click();
    await page.getByLabel("Retained execution").selectOption(run);
    await button("Validate retained run").click();
    await page.getByText("Violation", { exact: true }).waitFor();
    await page.locator(".dp-contract-change summary").first().click();
    await page.getByText(/response.body\/name/).waitFor();
    console.log("PASS breaking change review, impact, promotion and retained validation.");
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme });
      for (const width of [390, 1360]) {
        await page.setViewportSize({ width, height: 830 });
        const panel = page.locator(".dp-contract-page");
        await panel.waitFor();
        const dimensions = await panel.evaluate((el) => ({
          fits: document.documentElement.scrollWidth <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1,
          scheme: getComputedStyle(el).color, width: el.clientWidth,
        }));
        assert.ok(dimensions.fits, "Contract panel overflow at " + width);
        console.log("Contract panel", colorScheme, width, dimensions.scheme, dimensions.width);
        await tab("Compare").click();
        await page.getByLabel("Old version").selectOption("1");
        await page.locator(".dp-contract-change summary").first().waitFor();
        await tab("Validation").click();
        await page.getByText("Violation", { exact: true }).waitFor();
      }
    }
    const [contract] = await sql`SELECT id,baseline FROM "ApiContract" WHERE "projectId"=${project}`;
    assert.equal(contract.baseline, 2);
    assert.equal((await api(token, new URLSearchParams({ project: otherProject, contract: contract.id }))).status, 404);
    for (const format of ["csv", "json", "pdf"]) {
      const report = await api(token, new URLSearchParams({ project, contract: contract.id, format }));
      assert.equal(report.status, 200);
      assert.ok((await report.arrayBuffer()).byteLength > 100);
    }
    const [event] = await sql`SELECT count(*)::int AS count FROM "NotificationEvent" WHERE "workspaceId"=${workspace} AND kind IN ('contract','breaking')`;
    assert.equal(event.count, 2);
    console.log("PASS Light and Dark, cross-project denial, alert events and all three report formats.");
  }
} catch (error) {
  console.error(error.message.slice(0, 400), error.stack?.split("\n").find((line) => line.includes("contracts.mjs:")));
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
