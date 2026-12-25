/** Purpose: Verifies the installed CLI and rendered integrations using disposable development records. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { neon } from "@neondatabase/serverless";

const endpoint = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
const direct = new URL(process.env.DIRECT_URL);
const pooled = new URL(process.env.DATABASE_URL);
assert.equal(direct.hostname, endpoint);
assert.equal(pooled.hostname.replace("-pooler.", "."), endpoint);
assert.equal(direct.pathname, pooled.pathname);
const sql = neon(direct.href);
const origin = "http://127.0.0.1:32216";
const directory = process.env.STUDIO_CLI_FIXTURE_DIR;
const browserOnly = process.argv.includes("--browser-only");
const coordinationOnly = process.argv.includes("--coordination-only");
const productionBrowser = process.argv.includes("--production-browser");
const browserOrigin = productionBrowser ? "https://studio.example.test" : origin;
const [user, workspace, project, suite, strangerProject] = Array.from({ length: 5 }, randomUUID);
const session = randomBytes(32).toString("base64url");
const email = `cli-ci-${user}@example.test`;
const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
let seeded = false;
let browser;
let chromiumContext;
let worker;
let workerExit;

async function workspaceApi(resource, method, input) {
  const response = await fetch(origin + "/api/workspace/" + resource, { method, headers: { origin, cookie: "studio-session=" + session,
    "content-type": "application/json", "x-studio-request": "1", "x-studio-workspace": workspace }, body: input && JSON.stringify(input) });
  const body = await response.json();
  assert.equal(response.status, 200, body.message);
  return body;
}

try {
  const definition = { id: "manual-cli-fixture", name: "Example API", request: { method: "GET", url: "https://example.com/" },
    assertions: [{ type: "status", expected: 200 }] };
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${user},${email},'CI fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${user},${createHash("sha256").update(session).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'CLI CI verification','TEAM',now())`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${user},'OWNER')`,
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'CLI verification project',now()), (${strangerProject},NULL,'CLI isolation fixture',now())`,
    sql`INSERT INTO "TestSuite" (id,"projectId",name,"updatedAt") VALUES (${suite},${project},'Example API suite',now())`,
    sql`INSERT INTO "TestCase" (id,"suiteId",position,name,definition,"updatedAt") VALUES (${randomUUID()},${suite},0,'Example API',${JSON.stringify(definition)}::jsonb,now())`,
  ]);
  seeded = true;
  let historyId;
  if (browserOnly) {
    historyId = randomUUID();
    await sql`INSERT INTO "TestRun" (id,"projectId","suiteId","kind","status","durationMs","source","ciMetadata")
      VALUES (${historyId},${project},${suite},'SUITE','PASS',100,'GITHUB', '{"repository":"fixture/studio","runId":"123"}')`;
  } else if (coordinationOnly) {
    const token = await workspaceApi("ci-credentials", "POST", { action: "create", name: "Queue verification",
      type: "workspace", projectId: project, permission: "EXECUTE", days: 1 });
    const credentialId = token.credential.id;
    const request = (path, body, key) => fetch(origin + "/api/v1/" + path, {
      method: body ? "POST" : "GET", headers: { authorization: "Bearer " + token.secret, "content-type": "application/json",
        ...(key && { "idempotency-key": key }) }, body: body && JSON.stringify(body),
    });
    const absent = await request("health");
    assert.equal(absent.status, 503);
    const expired = randomUUID();
    const pending = Array.from({ length: 20 }, randomUUID);
    await sql.transaction([
      sql`INSERT INTO "CiJob" (id,"workspaceId","projectId","credentialId","idempotencyKey","inputDigest",source,input,state,"leaseUntil","expiresAt")
        VALUES (${expired},${workspace},${project},${credentialId},${expired},'fixture','CLI','{}','RUNNING',now()-interval '1 minute',now()+interval '1 minute')`,
      ...pending.map((id) => sql`INSERT INTO "CiJob" (id,"workspaceId","projectId","credentialId","idempotencyKey","inputDigest",source,input,"leaseUntil","expiresAt")
        VALUES (${id},${workspace},${project},${credentialId},${id},'fixture','CLI','{}',now()+interval '10 minutes',now()+interval '10 minutes')`),
    ]);
    worker = spawn(process.execPath, ["--conditions=react-server", "--import=tsx", "scripts/ci-worker.ts"], {
      env: { ...process.env, NODE_ENV: "development", WORKSPACE_PERSISTENCE_ENABLED: "true", STUDIO_EXTERNAL_API_ENABLED: "true",
        STUDIO_EXTERNAL_API_POLICY: "public", STUDIO_EXTERNAL_API_CONTROL: "postgres", STUDIO_CI_WORKSPACE_SCOPE: workspace },
      stdio: ["ignore", "inherit", "inherit"], windowsHide: true,
    });
    workerExit = once(worker, "exit");
    for (let attempt = 0; ; attempt++) {
      const [{ state }] = await sql`SELECT state FROM "CiJob" WHERE id=${expired}::uuid`;
      if (state === "ERROR") break;
      assert.ok(attempt < 15 && worker.exitCode === null, "The worker did not recover the expired claim.");
      await pause(750);
    }
    assert.equal((await request("health")).status, 200);
    assert.equal((await request("executions", { kind: "suites", id: suite }, randomUUID())).status, 429);
    const cancelled = await request(`executions/${pending[0]}/cancel`, {});
    assert.equal(cancelled.status, 202);
    assert.equal((await cancelled.json()).state, "CANCELLED");
    const rotated = await workspaceApi("ci-credentials", "POST", { action: "rotate", id: credentialId, days: 1 });
    assert.notEqual(rotated.credential.id, credentialId);
    assert.equal((await request("auth")).status, 403);
    await sql`UPDATE "CiCredential" SET "expiresAt"=now()-interval '1 second' WHERE id=${rotated.credential.id}::uuid`;
    assert.equal((await fetch(origin + "/api/v1/auth", { headers: { authorization: "Bearer " + rotated.secret } })).status, 403);
    console.log("PASS scoped worker readiness, fail-closed admission, bounded queue, cancellation, crash recovery, rotation and expiry");
  } else {
  worker = spawn(process.execPath, ["--conditions=react-server", "--import=tsx", "scripts/ci-worker.ts"], {
    env: { ...process.env, NODE_ENV: "development", WORKSPACE_PERSISTENCE_ENABLED: "true", STUDIO_EXTERNAL_API_ENABLED: "true",
      STUDIO_EXTERNAL_API_POLICY: "public", STUDIO_EXTERNAL_API_CONTROL: "postgres", STUDIO_CI_WORKSPACE_SCOPE: workspace },
    stdio: ["ignore", "inherit", "inherit"], windowsHide: true,
  });
  workerExit = once(worker, "exit");
  for (let attempt = 0; ; attempt++) {
    const ready = await sql`SELECT id FROM "CiWorker" WHERE "workspaceId"=${workspace}::uuid AND "readyUntil">now()`;
    if (ready.length) break;
    assert.ok(attempt < 15 && worker.exitCode === null, "The disposable worker did not become ready.");
    await pause(750);
  }
  const personal = await workspaceApi("ci-credentials", "POST", { action: "create", name: "CLI personal",
    type: "personal", projectId: project, permission: "EXECUTE", days: 1 });
  const token = await workspaceApi("ci-credentials", "POST", { action: "create", name: "CLI automation",
    type: "workspace", projectId: project, permission: "EXECUTE", days: 1 });
  const [{ hash }] = await sql`SELECT hash FROM "CiCredential" WHERE id=${token.credential.id}::uuid`;
  assert.equal(hash, createHash("sha256").update(token.secret).digest("hex"));
  const api = (secret, path, data, key) => fetch(origin + "/api/v1/" + path, {
    method: data ? "POST" : "GET", headers: { authorization: "Bearer " + secret, "content-type": "application/json",
      ...(key && { "idempotency-key": key }) }, body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal((await api(token.secret, "executions", { id: suite, kind: "suites", projectId: strangerProject }, randomUUID())).status, 404);
  await sql`UPDATE "WorkspaceMember" SET role='VIEWER' WHERE "workspaceId"=${workspace}::uuid AND "userId"=${user}::uuid`;
  assert.equal((await api(personal.secret, "executions", { id: suite, kind: "suites" }, randomUUID())).status, 403);
  const invoke = promisify(execFile);
  const cli = join(directory, "node_modules", "api-testing-studio-cli", "dist", "main.js");
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, STUDIO_SERVER: origin, STUDIO_TOKEN: token.secret,
    GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "fixture/studio", GITHUB_RUN_ID: "123", GITHUB_SHA: "a".repeat(40),
    GITHUB_STEP_SUMMARY: join(directory, "summary.md") };
  const key = randomUUID();
  await invoke(process.execPath, [cli, "run", "suite", "--id", suite, "--case", definition.id, "--key", key, "--json",
    "--json-out", "studio.json", "--junit-out", "studio.xml", "--timeout", "100"], { env, cwd: directory, timeout: 110_000 });
  const run = JSON.parse(await readFile(join(directory, "studio.json"), "utf8"));
  assert.ok(run.historyId);
  historyId = run.historyId;
  assert.equal(run.state, "PASSED");
  assert.match(await readFile(join(directory, "studio.xml"), "utf8"), /failures="0"/);
  assert.match(await readFile(join(directory, "summary.md"), "utf8"), /Studio History/);
  const repeated = await api(token.secret, "executions", { id: suite, kind: "suites", caseId: definition.id, source: "GITHUB", metadata: {
    repository: "fixture/studio", commit: "a".repeat(40), runId: "123",
  } }, key);
  assert.equal(repeated.status, 202, JSON.stringify(await repeated.clone().json()));
  assert.equal((await repeated.json()).id, run.id);
  await sql`UPDATE "WorkspaceMember" SET role='OWNER' WHERE "workspaceId"=${workspace}::uuid AND "userId"=${user}::uuid`;
  await workspaceApi("ci-credentials", "POST", { action: "revoke", id: token.credential.id });
  assert.equal((await api(token.secret, "auth")).status, 403);
  console.log("PASS installed CLI, GitHub-style environment and reports, token hashing, revocation, role isolation and idempotency");
  }

  if (!coordinationOnly) {
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: "light" });
  chromiumContext = context;
  if (productionBrowser) {
    await context.route(browserOrigin + "/**", async (route) => {
      try {
        const url = new URL(route.request().url());
        const response = await route.fetch({ url: "http://127.0.0.1:32217" + url.pathname + url.search, maxRedirects: 0,
          headers: { ...await route.request().allHeaders(), "accept-encoding": "identity" } });
        await route.fulfill({ response });
      } catch { await route.abort().catch(() => {}); }
    });
  }
  await context.addCookies([{ url: browserOrigin, name: productionBrowser ? "__Host-studio-session" : "studio-session",
    value: session, httpOnly: true, secure: productionBrowser }]);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("Browser exception:", error.name));
  page.on("response", (response) => {
    if (response.url().includes("/api/workspace/") && response.status() >= 400) {
      console.error("Workspace response:", new URL(response.url()).pathname, response.status());
    }
  });
  page.setDefaultTimeout(20_000);
  // Exercise rendered application behavior without reconnecting to the development file watcher.
  await page.routeWebSocket(/\/_next\/webpack-hmr/, () => {});
  await page.goto(browserOrigin + "/?" + new URLSearchParams({ workspace, project, view: "settings", ciKind: "suite", ciDefinition: suite }),
    { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Integrations", exact: true }).waitFor();
  await page.locator(`select option[value="${project}"]`).waitFor({ state: "attached" });
  const suiteSelect = page.locator("select").filter({ has: page.locator(`option[value="${suite}"]`) });
  await suiteSelect.waitFor();
  assert.equal(await suiteSelect.inputValue(), suite);
  await page.getByLabel("Studio workflow repository").fill("fixture/studio");
  await page.getByLabel("Workflow commit SHA").fill("b".repeat(40));
  await page.getByRole("button", { name: "Download workflow" }).waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download workflow" }).click()]);
  assert.equal(download.suggestedFilename(), "api-testing.yml");
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole("button", { name: "Access tokens", exact: true }).click();
  await page.getByRole("button", { name: "Create token" }).click();
  await page.getByRole("dialog", { name: "Create access token" }).getByLabel("Token name").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "System", exact: true }).click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), null);
  await page.goto(browserOrigin + "/?" + new URLSearchParams({ workspace, project, view: "history", run: historyId }));
  await page.getByRole("link", { name: "Open GitHub Actions run" }).waitFor();
  console.log("PASS Chromium integration YAML download, access-token dialog, themes, narrow layout and History link");
  }
} finally {
  try {
    await chromiumContext?.unrouteAll({ behavior: "wait" });
    await browser?.close();
  }
  finally {
    if (worker && worker.exitCode === null) {
      worker.kill();
      await workerExit;
    }
    if (seeded) {
      await sql.transaction([
        sql`DELETE FROM "CiWorker" WHERE "workspaceId"=${workspace}::uuid`,
        sql`DELETE FROM "CiCredentialEvent" WHERE "workspaceId"=${workspace}::uuid`,
        sql`DELETE FROM "CiJob" WHERE "workspaceId"=${workspace}::uuid`,
        sql`DELETE FROM "CiCredential" WHERE "workspaceId"=${workspace}::uuid`,
        sql`DELETE FROM "OutboundExecution" WHERE "workspaceId"=${workspace}::uuid`,
        sql`DELETE FROM "OutboundRate" WHERE "key"=ANY(${["start:workspace:", "hop:workspace:", "start:account:", "hop:account:"].map(prefix => prefix + workspace)}::text[])`,
        sql`DELETE FROM "Project" WHERE id=${strangerProject}::uuid AND "workspaceId" IS NULL`,
        sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
        sql`DELETE FROM "User" WHERE id=${user}::uuid AND email=${email}`,
      ]);
      console.log("PASS disposable record cleanup");
    }
  }
}
