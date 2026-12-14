/** Purpose: Exercises productivity flows in Chromium and Neon using disposable scoped records. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const direct = new URL(process.env.DIRECT_URL);
const pooled = new URL(process.env.DATABASE_URL);
assert.ok(process.env.STUDIO_NEON_VERIFY_HOST && direct.hostname === process.env.STUDIO_NEON_VERIFY_HOST, "Confirm the authorized Neon endpoint");
assert.ok(pooled.hostname.replace("-pooler.", ".") === direct.hostname && pooled.pathname === direct.pathname, "The runtime URL must target the same database");
const sql = neon(direct.href);
const require = createRequire(import.meta.url);
const { chromium } = await import(pathToFileURL(require.resolve(process.env.STUDIO_PLAYWRIGHT_MODULE || "playwright")).href);
const origin = "http://127.0.0.1:3000";
const target = "http://127.0.0.1:4000/api/products";
assert.ok((await fetch(origin + "/design-preview")).ok, "Start the local development server");
assert.ok((await fetch(target)).ok, "Start the local sandbox");
const output = join(tmpdir(), "api-studio-productivity");
const owner = randomUUID(), viewer = randomUUID(), workspace = randomUUID(), project = randomUUID(), request = randomUUID(), folder = randomUUID();
const other = randomUUID();
const email = (id) => `productivity-${id}@example.test`;
const tokens = Array.from({ length: 3 }, () => randomBytes(32).toString("base64url"));
const digest = (value) => createHash("sha256").update(value).digest("hex");
const url = (view) => `${origin}/?${new URLSearchParams({ view, workspace, project })}`;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const captured = { url: target, method: "GET" };
const testCase = { name: "Products return 200", request: captured, assertions: [{ type: "status", expected: 200 }] };
const definition = { requestId: request, generation: { request: captured, successStatus: 200, fields: [] }, cases: [testCase] };
const spec = JSON.stringify({ openapi: "3.0.3", info: { title: "Disposable project API", version: "1" },
  servers: [{ url: "http://127.0.0.1:4000" }], paths: {
    "/api/products": { get: { responses: { 200: { description: "Products" } } } },
    "/api/regression/product": { get: { responses: { 200: { description: "Product" } } } },
  } });
const failures = [];
let browser;
async function check(label, action) {
  if (process.env.STUDIO_PRODUCTIVITY_FOCUS && !label.startsWith(process.env.STUDIO_PRODUCTIVITY_FOCUS)) return;
  try { await action(); console.log(`PASS ${label}`); }
  catch (error) { failures.push(label); console.error(`FAIL ${label}: ${String(error.message).split("\n").slice(0, 6).join("\n")}`); }
}
function scoped(page, path, data, method = "POST", headers = {}) {
  return page.request.fetch(`${origin}/api/${path}`, { method, headers: { origin, "x-studio-request": "1", "x-studio-workspace": workspace, ...headers }, data });
}
async function choose(page, label, name) {
  await page.getByRole("button", { name: new RegExp(`^${label}:`) }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}
async function modalName(page, title, value, submit) {
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByRole("textbox", { name: "Name" }).fill(value);
  await button(dialog, submit).click();
  await dialog.waitFor({ state: "hidden" });
}
async function openRequest(page) {
  await page.goto(url("request"));
  if (page.viewportSize().width <= 850) await button(page, "Show Explorer").click();
  await page.locator(`#dp-resource-${request}`).click();
  await page.getByRole("textbox", { name: "Request URL" }).waitFor();
}

try {
  await mkdir(output, { recursive: true });
  await sql.transaction([
    ...[owner, viewer].map((id) => sql`insert into "User" ("id","email","name","passwordHash","emailVerifiedAt","updatedAt") values (${id},${email(id)},'Disposable productivity fixture','fixture-no-password-login',now(),now())`),
    sql`insert into "Workspace" ("id","name","type","updatedAt") values (${workspace},'Productivity fixture','TEAM',now())`,
    sql`insert into "WorkspaceMember" ("workspaceId","userId","role") values (${workspace},${owner},'OWNER'),(${workspace},${viewer},'VIEWER')`,
    sql`insert into "Project" ("id","workspaceId","name","updatedAt") values (${project},${workspace},'Productivity API',now())`,
    sql`insert into "Collection" ("id","projectId","name","updatedAt") values (${folder},${project},'Disposable folder',now())`,
    sql`insert into "SavedRequest" ("id","projectId","name","method","url","timeoutMs","config","updatedAt")
      values (${request},${project},'Products','GET',${target},10000,${JSON.stringify({ headers: [], queries: [], auth: { type: "none" } })}::jsonb,now())`,
    ...[[owner, tokens[0], randomUUID()], [viewer, tokens[1], randomUUID()], [owner, tokens[2], other]].map(([id, token, session]) =>
      sql`insert into "Session" ("id","userId","tokenHash","expiresAt") values (${session},${id},${digest(token)},now()+interval '1 hour')`),
  ]);
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  async function user(token) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await context.addCookies([{ name: "studio-session", value: token, url: origin, httpOnly: true }]);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    return page;
  }
  const page = await user(tokens[0]);
  const viewerPage = await user(tokens[1]);
  const otherDevice = await user(tokens[2]);
  await page.goto(url("projects"));
  await page.getByText("Productivity API", { exact: true }).first().waitFor();

  await check("bulk import review, duplicate naming, atomic validation and Viewer denial", async () => {
    await page.goto(url("openapi"));
    const editor = page.getByRole("textbox", { name: "OpenAPI JSON specification" });
    await editor.focus();
    await page.keyboard.insertText(spec);
    await button(page, "Validate and detect").click();
    await page.getByRole("checkbox", { name: "Select GET /api/products" }).waitFor();
    await page.getByRole("checkbox", { name: "Select GET /api/products" }).check();
    await button(page, "Review import (1)").waitFor();
    await button(page, "Select all").click();
    await button(page, "Review import (2)").click();
    await button(page.getByRole("dialog", { name: "Import selected operations" }), "Import requests").click();
    await page.getByText("Saved 2 requests.", { exact: true }).waitFor();
    const payload = { projectId: project, collectionId: null, source: spec, format: "json", selected: [{ index: 0, serverIndex: 0 }, { index: 1, serverIndex: 0 }] };
    assert.equal((await scoped(viewerPage, "workspace/import-openapi", payload)).status(), 403);
    assert.equal((await scoped(page, "workspace/import-openapi", { ...payload, selected: [...payload.selected, { index: 99, serverIndex: 0 }] })).status(), 400);
    assert.equal((await scoped(page, "workspace/import-openapi", payload)).status(), 201);
    const rows = await sql`select "name" from "SavedRequest" where "projectId"=${project} order by "name"`;
    assert.equal(rows.length, 5);
    assert.ok(rows.some(({ name }) => name === "GET /api/products (2)"));
    assert.equal((await scoped(page, "workspace/import-openapi", { ...payload, collectionId: folder })).status(), 201);
    const [nested] = await sql`select count(*)::int as count from "SavedRequest" where "projectId"=${project} and "collectionId"=${folder}`;
    assert.equal(nested.count, 2);
    await page.screenshot({ path: join(output, "import-desktop.png") });
  });

  await check("saved generated and manual suite reopens, runs, retains history, and rejects a stale mutation", async () => {
    const create = await scoped(page, "workspace/automation/suites", { projectId: project, name: "Product checks", definition });
    assert.equal(create.status(), 201);
    const item = await create.json();
    await openRequest(page);
    await button(page.getByRole("navigation", { name: "Request tools" }), "Tests").click();
    await page.getByText("Saved test suites", { exact: true }).click();
    await choose(page, "Open test suite", "Product checks");
    await page.getByText("Products return 200", { exact: true }).waitFor();
    await page.getByRole("row").filter({ hasText: "Products return 200" }).getByText("Manual", { exact: true }).waitFor();
    await button(page, "Run All Tests").click();
    await page.getByText("Run saved to history.", { exact: true }).waitFor();
    await button(page, "Refresh history").click();
    await page.getByRole("button", { name: /Historical run:/ }).waitFor();
    const copy = await scoped(page, "workspace/automation/suites", { projectId: project, sourceId: item.id, name: "Copy checks" });
    assert.equal(copy.status(), 201);
    const renamed = await scoped(page, "workspace/automation/suites", { projectId: project, id: item.id, revision: item.revision, name: "Renamed checks" });
    assert.equal(renamed.status(), 201);
    assert.equal((await scoped(page, "workspace/automation/suites", { projectId: project, id: item.id, revision: item.revision, name: "Stale" })).status(), 409);
    await page.reload();
    await page.getByText("Saved test suites", { exact: true }).click();
    await choose(page, "Open test suite", "Renamed checks");
    await page.getByText("Products return 200", { exact: true }).waitFor();
    const [run] = await sql`select count(*)::int as count from "TestRun" where "suiteId"=${item.id} and "status"='PASS'`;
    assert.equal(run.count, 1);
    await page.screenshot({ path: join(output, "suite-desktop.png") });
  });

  await check("workflow persistence, continuing after a failure, and server cancellation before another step starts", async () => {
    const steps = [{ ...testCase, id: "first", name: "Intentionally mismatched status", assertions: [{ type: "status", expected: 404 }], continueOnFailure: true },
      { ...testCase, id: "second", name: "Independent products" }];
    const created = await scoped(page, "workspace/automation/workflows", { projectId: project, name: "Product workflow", definition: { timeoutMs: 10000, steps } });
    assert.equal(created.status(), 201);
    const item = await created.json();
    await page.goto(url("chains"));
    await page.getByText("Saved workflows", { exact: true }).click();
    await choose(page, "Open workflow", "Product workflow");
    await page.getByRole("checkbox", { name: "Continue on failure for this step" }).waitFor();
    await button(page, "Run chain").click();
    await page.getByText("Run saved to history.", { exact: true }).waitFor();
    const [run] = await sql`select count(*)::int as count from "TestRun" where "workflowId"=${item.id} and "status"='FAIL'`;
    assert.equal(run.count, 1);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let intercepted;
    const waiting = new Promise((resolve) => { intercepted = resolve; });
    await page.route("**/api/playground/workflows/run", async (route) => { intercepted(); await gate; await route.continue(); }, { times: 1 });
    await button(page, "Run chain").click();
    await waiting;
    try {
      const accepted = page.waitForResponse((response) => response.url().endsWith("/api/playground/cancel") && response.status() === 202);
      await button(page, "Cancel").click();
      await accepted;
    } finally { release(); }
    await page.getByText("Cancelled before this step started.", { exact: true }).first().waitFor();
    const [cancelled] = await sql`select count(*)::int as count from "TestRun" where "workflowId"=${item.id} and "status"='CANCELLED'`;
    assert.equal(cancelled.count, 1);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(output, "workflow-narrow-dark.png"), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await page.setViewportSize({ width: 1366, height: 900 });
  });

  await check("trusted regression capture, saved comparison and reopen", async () => {
    await openRequest(page);
    const response = page.waitForResponse((reply) => reply.url().endsWith("/api/playground/request") && reply.status() === 200);
    await page.locator("#dp-send").click();
    assert.ok((await (await response).json()).captureReceipt);
    await button(page.getByRole("navigation", { name: "Request tools" }), "Regression").click();
    await button(page, "Capture baseline").click();
    await page.getByText("Saved baselines", { exact: true }).click();
    await button(page, "Save baseline").click();
    await modalName(page, "Save baseline", "Product baseline", "Save");
    await button(page, "Run and compare").click();
    await page.getByText("Comparison saved to history.", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("Saved baselines", { exact: true }).click();
    await choose(page, "Open baseline", "Product baseline");
    await page.getByRole("button", { name: /Historical run:/ }).waitFor();
    await page.screenshot({ path: join(output, "regression-desktop-dark.png") });
  });

  await check("session inventory, cross-account denial and revocation in another browser", async () => {
    await page.goto(url("account"));
    await button(page.getByRole("navigation", { name: "Settings sections" }), "Sessions").click();
    const inventory = page.getByRole("region", { name: "Active sessions" });
    await inventory.waitFor();
    const listing = await (await scoped(page, "auth/sessions", undefined, "GET")).json();
    assert.ok(listing.sessions.some((session) => session.id === other && !session.current));
    assert.ok(listing.sessions.every((session) => !("tokenHash" in session)));
    assert.equal((await scoped(viewerPage, "auth/sessions", { id: other }, "DELETE")).status(), 404);
    await button(inventory, "Revoke").click();
    await button(page.getByRole("dialog", { name: "Revoke this session?" }), "Revoke").click();
    await page.getByText("Session revoked.", { exact: true }).waitFor();
    await otherDevice.goto(url("projects"));
    await otherDevice.waitForURL(/\/login/);
    for (const theme of ["Light", "Dark"]) {
      for (const [layout, viewport] of [["desktop", { width: 1366, height: 900 }], ["narrow", { width: 390, height: 844 }]]) {
        await page.setViewportSize(viewport);
        await choose(page, "Theme", theme);
        assert.equal(await page.locator("html").getAttribute("data-theme"), theme.toLowerCase());
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        await page.screenshot({ path: join(output, `sessions-${layout}-${theme.toLowerCase()}.png`), fullPage: true });
      }
    }
  });

  await check("variable availability, masked metadata and insertion of references", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 390, height: 844 });
    const synthetic = randomBytes(16).toString("hex");
    const response = await scoped(page, "workspace/environments", { projectId: project, name: "Disposable variables", variables: [
      { name: "baseUrl", type: "text", enabled: true, value: "http://127.0.0.1:4000" },
      { name: "disabledExample", type: "text", enabled: false, value: "off" },
      { name: "apiToken", type: "secret", enabled: true, value: synthetic },
    ] });
    assert.equal(response.status(), 201);
    const { id } = await response.json();
    assert.equal((await scoped(page, "workspace/environments", { projectId: project, environmentId: id }, "PUT")).status(), 200);
    await openRequest(page);
    await button(page, "Response tools").click();
    await page.getByRole("menuitem", { name: "Open utility panel", exact: true }).click();
    await page.getByRole("tab", { name: "Variables", exact: true }).click();
    const variables = page.getByRole("region", { name: "Variable references" });
    await variables.getByText("Secret configured", { exact: true }).waitFor();
    await variables.getByText("Disabled", { exact: true }).waitFor();
    assert.ok(!(await variables.innerText()).includes(synthetic));
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await button(variables, "Copy reference for apiToken").click();
    await variables.getByText("Copied", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "{{apiToken}}");
    const address = page.getByRole("textbox", { name: "Request URL" });
    await address.fill("{{missingValue}}");
    await variables.getByText("Unresolved", { exact: true }).waitFor();
    await address.selectText();
    await button(variables, "Insert reference for baseUrl").click();
    assert.equal(await address.inputValue(), "{{baseUrl}}");
    await page.screenshot({ path: join(output, "variables-narrow-dark.png"), fullPage: true });
  });
} finally {
  try { await browser?.close(); }
  finally {
    await sql.transaction([
      sql`delete from "Workspace" where "id"=${workspace} and "name"='Productivity fixture'`,
      sql`delete from "User" where ("id"=${owner} and "email"=${email(owner)}) or ("id"=${viewer} and "email"=${email(viewer)})`,
    ]);
    const [remaining] = await sql`select ((select count(*) from "Workspace" where "id"=${workspace}) +
      (select count(*) from "User" where "id" in (${owner},${viewer})))::int as count`;
    assert.equal(remaining.count, 0);
    console.log("PASS removed and checked only the disposable records");
  }
}
assert.deepEqual(failures, []);
