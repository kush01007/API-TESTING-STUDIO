/** Purpose: Verifies approved HTTP requests, the sandbox and scoped authorization in a disposable Workbench. */

import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const designated = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
const direct = new URL(process.env.DIRECT_URL);
const pool = new URL(process.env.DATABASE_URL);
assert.ok(direct.hostname === designated && pool.hostname.replace("-pooler.", ".") === designated && direct.pathname === pool.pathname);
const origin = "http://127.0.0.1:" + Number(process.env.STUDIO_EXTERNAL_TEST_DEV_PORT);
const production = "http://127.0.0.1:" + Number(process.env.STUDIO_EXTERNAL_TEST_PROD_PORT);
const productionOrigin = "https://studio.example.test";
const publicPolicy = process.env.STUDIO_EXTERNAL_API_POLICY === "public";
const workerOnly = process.argv.includes("--worker-only");
const workspace = publicPolicy ? randomUUID() : process.env.STUDIO_EXTERNAL_API_WORKSPACES;
assert.match(workspace, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
if (publicPolicy) {
  assert.equal(process.env.STUDIO_EXTERNAL_API_WORKSPACES?.trim() ?? "", "");
  assert.equal(process.env.STUDIO_EXTERNAL_API_ORIGINS?.trim() ?? "", "");
} else assert.equal(process.env.STUDIO_EXTERNAL_API_ORIGINS, "http://example.com,https://example.com");
const sql = neon(direct.href);
const otherInstance = neon(pool.href);
const [project, saved, foreignWorkspace, foreignProject] = Array.from({ length: 4 }, () => randomUUID());
const people = ["OWNER", "VIEWER"].map((role) => ({ role, id: randomUUID(), session: randomUUID(), token: randomBytes(32).toString("base64url") }));
const require = createRequire(import.meta.url);
const b = (root, name) => root.getByRole("button", { name, exact: true });
const output = join(tmpdir(), "api-studio-external-execution");
let browser;
let seeded = false;

function send(base, person, data, { projectId = project, workspaceId = workspace, path = "playground/request", extra = {}, method = "POST" } = {}) {
  const prod = base === production;
  return fetch(base + "/api/" + path, { method, headers: {
    origin: prod ? productionOrigin : origin, "x-studio-request": "1", "content-type": "application/json",
    ...(person && { cookie: (prod ? "__Host-" : "") + "studio-session=" + person.token }),
    "x-studio-workspace": workspaceId, "x-studio-execution": randomUUID(), ...(projectId && { "x-studio-history-project": projectId }), ...extra,
  }, ...(method === "GET" ? {} : { body: JSON.stringify(data) }) });
}

async function expectStatus(response, status) {
  const data = await response.json();
  assert.equal(response.status, status, data.message);
  return data;
}

try {
  await mkdir(output, { recursive: true });
  await sql.transaction([
    ...people.map(({ id }) => sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt")
      VALUES (${id},${"external-fixture-" + id + "@example.test"},'External verification','fixture-only',now(),now())`),
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'External API verification','TEAM',now()),
      (${foreignWorkspace},'Unapproved verification workspace','TEAM',now())`,
    ...people.map(({ id, role }) => sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${id},${role})`),
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${foreignWorkspace},${people[0].id},'OWNER')`,
    ...people.map(({ id, session, token }) => sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES
      (${session},${id},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`),
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'Approved API project',now()),
      (${foreignProject},${foreignWorkspace},'Unapproved API project',now())`,
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES
      (${saved},${project},'Example API','GET','https://example.com/',10000,'{"headers":[],"queries":[],"auth":{"type":"none"}}',now())`,
  ]);
  seeded = true;
  const [owner, viewer] = people;
  if (workerOnly) {
    assert.equal(publicPolicy, true);
    const id = randomUUID();
    const child = fork(new URL("./outbound-worker.ts", import.meta.url), [owner.id, workspace, owner.session, id], {
      execArgv: ["--conditions=react-server", "--import=tsx"],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: { ...process.env, NODE_ENV: "development", STUDIO_EXTERNAL_API_ENABLED: "true",
        STUDIO_EXTERNAL_API_CONTROL: "postgres", WORKSPACE_PERSISTENCE_ENABLED: "true" },
    });
    const finished = once(child, "exit");
    try {
      assert.equal((await Promise.race([once(child, "message", { signal: AbortSignal.timeout(10_000) }), finished]))[0], "ready");
      const cancelled = once(child, "message", { signal: AbortSignal.timeout(8_000) });
      await expectStatus(await send(origin, owner, { id }, { path: "playground/cancel" }), 202);
      assert.equal((await Promise.race([cancelled, finished]))[0], "cancelled");
      assert.equal((await finished)[0], 0);
    } finally { if (child.exitCode === null) { child.kill(); await finished; } }
    const external = { url: "https://example.com/", method: "GET" };
    const asserted = await expectStatus(await send(origin, owner, { request: external, assertions: [{ type: "status", expected: 200 }] },
      { path: "playground/tests/assert" }), 200);
    assert.equal(asserted.result.status, "PASS");
    const capture = await expectStatus(await send(origin, owner, external, { extra: { "x-studio-capture": "1" } }), 200);
    const { captureReceipt } = capture;
    const snapshot = { ...capture };
    for (const field of ["captureReceipt", "executed", "runId"]) delete snapshot[field];
    const regression = await expectStatus(await send(origin, owner, { projectId: project, request: external, snapshot,
      receipt: captureReceipt, options: { ignoredPaths: [], compareValues: false, toleranceMs: 5000, tolerancePercent: 100 } },
    { path: "playground/regression" }), 200);
    assert.equal(regression.response.statusCode, 200);
    console.log("PASS cross-process cooperative cancellation, public HTTPS assertions and regression");
  } else if (publicPolicy) {
    const external = { url: "https://example.com/", method: "GET" };
    const key = randomUUID();
    const start = async (client, execution, token, person = owner) => (await client`
      SELECT studio_outbound_start(${person.id}::uuid, ${workspace}::uuid, ${person.session}::uuid,
        ${execution}::uuid, ${token}::uuid, ARRAY[100,1,10], ARRAY[1000,100,100], 60000, 1) AS decision
    `)[0].decision;
    const renew = async (client, execution, token) => (await client`
      SELECT studio_outbound_renew(${owner.id}::uuid,${execution}::uuid,${token}::uuid) AS decision
    `)[0].decision;
    const hop = async (client, execution, token, scopedProject, host, limit, budget = 20) => (await client`
      SELECT studio_outbound_hop(${owner.id}::uuid,${execution}::uuid,${token}::uuid,${scopedProject}::uuid,
        ${host},NULL::inet,ARRAY[1000,${limit},100,100]::int[],${budget}::int) AS decision
    `)[0].decision;
    const ids = [randomUUID(), randomUUID()];
    const tokens = [randomUUID(), randomUUID()];
    const admissions = await Promise.all([start(sql, ids[0], tokens[0]), start(otherInstance, ids[1], tokens[1])]);
    assert.deepEqual([...admissions].sort(), ["concurrency", "ok"]);
    const index = admissions.indexOf("ok");
    const [id, token] = [ids[index], tokens[index]];
    assert.equal(await start(otherInstance, id, randomUUID()), "duplicate");
    assert.equal(await start(sql, randomUUID(), randomUUID(), viewer), "revoked");
    assert.equal(await hop(otherInstance, id, token, foreignProject, "example.com", 1), "revoked");
    assert.deepEqual((await Promise.all([hop(sql, id, token, project, "example.com", 1), hop(otherInstance, id, token, project, "example.com", 1)])).sort(), ["ok", "rate"]);
    assert.equal(await hop(otherInstance, id, token, project, "example.com", 100, 1), "budget");
    await expectStatus(await send(origin, owner, { id }, { path: "playground/cancel" }), 202);
    assert.equal(await renew(sql, id, token), "cancelled");
    await sql`UPDATE "OutboundExecution" SET "leaseUntil"=now()-interval '1 second' WHERE "userId"=${owner.id}::uuid AND id=${id}::uuid`;
    assert.equal(await renew(otherInstance, id, token), "expired");
    assert.equal(await start(otherInstance, ids[1 - index], tokens[1 - index]), "ok");
    await sql`UPDATE "OutboundExecution" SET "active"=false WHERE "userId"=${owner.id}::uuid AND id=ANY(${ids}::uuid[])`;
    await expectStatus(await send(origin, null, external), 401);
    await expectStatus(await send(origin, viewer, external), 403);
    await expectStatus(await send(origin, owner, external, { projectId: foreignProject }), 404);
    await sql`INSERT INTO "OutboundSuspension" ("scope","subject") VALUES ('account',${owner.id})`;
    await expectStatus(await send(origin, owner, external), 423);
    await sql`DELETE FROM "OutboundSuspension" WHERE "scope"='account' AND "subject"=${owner.id}`;
    const made = await expectStatus(await send(origin, owner, external, { extra: { "x-studio-execution": key } }), 200);
    assert.ok(made.statusCode === 200 && made.runId);
    await expectStatus(await send(origin, owner, external, { extra: { "x-studio-execution": key } }), 409);
    const replay = await expectStatus(await send(origin, owner, { id: made.runId }, { path: "playground/history/rerun" }), 200);
    assert.ok(replay.statusCode === 200 && replay.runId !== made.runId);
    console.log("PASS public onboarding, permissions, suspension, concurrent PostgreSQL admission, cancellation, expiry, deduplication and HTTPS rerun");
  }
  if (!workerOnly && process.env.STUDIO_EXTERNAL_TEST_PROD_PORT) {
    const external = { url: "https://example.com/", method: "GET" };
    await expectStatus(await send(production, null, external), 401);
    await expectStatus(await send(production, viewer, external), 403);
    await expectStatus(await send(production, owner, external, { projectId: foreignProject }), 404);
    const unapproved = await expectStatus(await send(production, owner, external, { workspaceId: foreignWorkspace, projectId: foreignProject }), 400);
    assert.equal(unapproved.failure, "blocked-destination");
    await expectStatus(await send(production, owner, external, { projectId: null }), 503);
    await expectStatus(await send(production, owner, { ...external, url: "http://127.0.0.1:4000/api/products" }), 400);
    const originGuard = await fetch(production + "/api/playground/request", { method: "POST", headers: { "content-type": "application/json",
      cookie: "__Host-studio-session=" + owner.token }, body: JSON.stringify(external) });
    assert.equal(originGuard.status, 403);
    const env = await expectStatus(await send(origin, owner, { projectId: project, name: "Approved destination",
      variables: [{ name: "baseUrl", type: "text", enabled: true, value: "https://example.com" }] }, { path: "workspace/environments" }), 201);
    const produced = await expectStatus(await send(production, owner, { ...external, url: "{{baseUrl}}/" }, {
      extra: { "x-studio-project": project, "x-studio-environment": env.id, "x-studio-environment-revision": env.updatedAt },
    }), 200);
    assert.equal(produced.kind, "response");
    assert.equal(produced.statusCode, 200);
    assert.ok(produced.runId && produced.capture.wireBytes > 0);
    const archived = await expectStatus(await send(production, owner, { id: produced.runId }, {
      path: "playground/history/rerun", extra: { "x-studio-execution": randomUUID() },
    }), 200);
    assert.equal(archived.statusCode, 200);
    assert.ok(archived.runId && archived.runId !== produced.runId);
    console.log("PASS production HTTPS, environment resolution, archived rerun, origin and session controls, Viewer denial and project/workspace isolation");
  }

  if (!workerOnly) {
  const { chromium } = await import(pathToFileURL(require.resolve(process.env.STUDIO_PLAYWRIGHT_MODULE ?? "playwright")).href);
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: "light" });
  await ctx.addCookies([{ name: "studio-session", url: origin, value: owner.token, httpOnly: true }]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view: "request" }));
  await page.locator(`#dp-resource-${saved}`).click();
  await page.getByText("Authorized API execution", { exact: true }).waitFor();
  const url = page.getByRole("textbox", { name: "Request URL", exact: true });
  const sendFromEditor = async (address) => {
    await url.fill(address);
    const reply = page.waitForResponse((res) => res.url().endsWith("/api/playground/request") && res.request().method() === "POST");
    await b(page, "Send").click();
    return (await reply).json();
  };
  const settings = async () => {
    await b(page, "Request options").click();
    await page.getByRole("menuitem", { name: "Request settings", exact: true }).click();
    return page.getByRole("dialog", { name: "Request settings" });
  };
  let dialog = await settings();
  await dialog.getByRole("checkbox", { name: "Follow redirects" }).check();
  await dialog.getByLabel("Maximum redirects").fill("2");
  await b(dialog, "Apply settings").click();
  const plain = await sendFromEditor("http://example.com/");
  assert.equal(plain.statusCode, 200);
  await page.getByRole("tab", { name: "Details", exact: true }).click();
  await page.getByText("Encoded response bytes", { exact: true }).waitFor();
  await page.screenshot({ path: join(output, "request-light.png") });
  const denied = await sendFromEditor(publicPolicy ? "http://127.0.0.1:32196/" : "https://unapproved.example.com/");
  assert.equal(denied.kind, "invalid-request");
  await page.getByText(publicPolicy ? /This destination is blocked/ : /outside the server's external execution policy/).waitFor();
  const sandbox = await sendFromEditor("http://127.0.0.1:4000/api/products");
  assert.equal(sandbox.statusCode, 200);
  await url.fill("http://127.0.0.1:4000/api/client-fixture/verification?view=delay");
  const cancelled = page.waitForResponse((res) => res.url().endsWith("/api/playground/cancel") && res.status() === 202);
  await b(page, "Send").click();
  await b(page, "Sending…").waitFor();
  await b(page, "Cancel").click();
  await cancelled;
  await page.getByText("Execution cancelled.", { exact: true }).waitFor();
  console.log("PASS Chromium HTTP request, blocked-origin feedback, sandbox response and tracked cancellation");

  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  dialog = await settings();
  await dialog.getByRole("heading", { name: "Request settings" }).waitFor();
  await b(dialog, "Cancel").click();
  await page.setViewportSize({ width: 390, height: 850 });
  dialog = await settings();
  assert.equal(await dialog.getByLabel("Maximum redirects").inputValue(), "2");
  await dialog.screenshot({ path: join(output, "settings-dark-narrow.png") });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await b(page, "Request options").evaluate((element) => element === document.activeElement), true);
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "Light", exact: true }).click();
  dialog = await settings();
  assert.equal(await dialog.evaluate((element) => element.getBoundingClientRect().right <= innerWidth), true);
  await b(dialog, "Cancel").click();
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "System", exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), null);

  await url.fill("https://example.com/");
  const editor = page.getByRole("navigation", { name: "Request tools" });
  await b(editor, "Tests").click();
  await page.getByRole("spinbutton", { name: "Expected success status", exact: true }).fill("200");
  await b(page, "Generate Tests").click();
  const suite = page.waitForResponse((res) => res.url().endsWith("/api/playground/tests/run") && res.ok());
  await b(page, "Run All Tests").click();
  assert.equal((await (await suite).json()).summary.passed, 1);
  await b(page, "Request options").click();
  await page.getByRole("menuitem", { name: "Add to Chain", exact: true }).click();
  await page.getByLabel("Expected status", { exact: true }).fill("200");
  const workflow = page.waitForResponse((res) => res.url().endsWith("/api/playground/workflows/run") && res.ok());
  await b(page, "Run chain").click();
  assert.equal((await (await workflow).json()).status, "PASS");
  console.log("PASS Chromium external suite and workflow, settings focus, Light, Dark and System at desktop and narrow widths");
  }
} finally {
  try { await browser?.close(); }
  finally {
    if (seeded) {
      await sql.transaction([
        sql`DELETE FROM "OutboundExecution" WHERE "userId"=ANY(${people.map(({ id }) => id)}::uuid[])`,
        sql`DELETE FROM "OutboundSuspension" WHERE scope='account' AND subject=ANY(${people.map(({ id }) => id)}::text[])`,
        sql`DELETE FROM "OutboundRate" WHERE "key"=ANY(${[
          ...people.flatMap(({ id }) => ["start:account:", "hop:account:", "cancel:account:"].map((prefix) => prefix + id)),
          ...[workspace, foreignWorkspace].flatMap((id) => ["start:workspace:", "hop:workspace:"].map((prefix) => prefix + id)),
        ]}::text[])`,
        sql`DELETE FROM "Workspace" WHERE id IN (${workspace}::uuid,${foreignWorkspace}::uuid)`,
        ...people.map(({ id }) => sql`DELETE FROM "User" WHERE id=${id}::uuid AND email=${"external-fixture-" + id + "@example.test"}`),
      ]);
      const [left] = await sql`SELECT COUNT(*)::int AS count FROM "Project" WHERE id IN (${project}::uuid,${foreignProject}::uuid)`;
      assert.equal(left.count, 0);
      console.log("PASS targeted disposable database cleanup");
    }
  }
}
