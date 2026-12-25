/** Purpose: Verifies the Workbench monitor journey with scoped workers and disposable database fixtures. */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setDefaultResultOrder } from "node:dns";
import { mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const host = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
setDefaultResultOrder("ipv4first");
const direct = new URL(process.env.DIRECT_URL), pool = new URL(process.env.DATABASE_URL);
assert.equal(direct.hostname, host);
assert.equal(pool.hostname.replace("-pooler.", "."), host);
assert.equal(direct.pathname, pool.pathname);
const sql = neon(direct.href);
const [actor, workspace, project, otherProject, request] = Array.from({ length: 5 }, randomUUID);
const session = randomBytes(32).toString("base64url");
const origin = "http://127.0.0.1:32256";
const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
const fixtureFolder = await mkdtemp(join(tmpdir(), "studio-monitor-http-"));
const fixture = join(fixtureFolder, "response.json");
const fixtureState = (value) => writeFile(fixture, JSON.stringify(value));
const workers = [];
let browser, seeded = false;

async function until(read) {
  for (let attempt = 0; attempt < 48; attempt++) {
    const value = await read();
    if (value) return value;
    await wait(425);
  }
  throw new Error("Timed out waiting for the scoped health worker.");
}

try {
  const verifyTls = !process.argv.includes("--controlled-only");
  await fixtureState(verifyTls ? "live" : 200);
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${actor},${`monitor-${actor}@example.test`},'Monitor fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${actor},${createHash("sha256").update(session).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'Health verification','TEAM',now())`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${actor},'OWNER')`,
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'Health project',now()),(${otherProject},${workspace},'Other project',now())`,
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES (${request},${project},'Example API','GET','https://example.com/',10000,'{"headers":[],"queries":[],"auth":{"type":"none"}}',now())`,
  ]);
  seeded = true;
  for (let i = 0; i < 2; i++) workers.push(spawn(process.execPath, ["--dns-result-order=ipv4first", "--conditions=react-server", "--import=./tests/live/mock-monitor-outbound.mjs",
    "--import=tsx", "scripts/ci-worker.ts"], { windowsHide: true, stdio: "inherit",
    env: { ...process.env, STUDIO_CI_WORKSPACE_SCOPE: workspace, STUDIO_MONITOR_FIXTURE: fixture, NODE_ENV: "development" } }));
  await until(async () => {
    assert.ok(workers.every(({ exitCode }) => exitCode === null), "A scoped worker exited before showing readiness");
    const [row] = await sql`SELECT count(*)::int AS count FROM "CiWorker" WHERE "workspaceId"=${workspace}::uuid AND "readyUntil">now()`;
    return row.count === 2;
  });
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  await context.addCookies([{ url: origin, name: "studio-session", value: session, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(40_000);
  await page.routeWebSocket(/\/_next\/webpack-hmr/, () => {});
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = () => page.getByRole("dialog");
  const details = page.getByRole("region", { name: "Monitor details" });
  const nav = page.getByRole("navigation", { name: "Studio navigation" });
  const headers = { Origin: origin, Cookie: "studio-session=" + session, "X-Studio-Workspace": workspace, "X-Studio-Request": "1" };
  page.on("response", (response) => {
    if (response.status() >= 400 && response.url().includes("/api/workspace/")) console.log(new URL(response.url()).pathname, response.status());
  });
  page.on("pageerror", (error) => console.log("Page error:", error.name));
  const projects = page.waitForResponse((response) => response.url().endsWith("/api/workspace/projects"));
  await page.goto(`${origin}/?${new URLSearchParams({ workspace, project, view: "request" })}`, { waitUntil: "domcontentloaded" });
  if ((await projects).status() === 503) await button("Retry projects").click();
  const explorer = page.locator(`#dp-resource-${project}`);
  await explorer.waitFor();
  if (await explorer.getAttribute("aria-expanded") === "false") await explorer.click();
  await page.locator(`#dp-resource-${request}`).click({ noWaitAfter: true });
  console.log("Saved request selected.");
  await button("Request options").click();
  await page.getByRole("menuitem", { name: "Monitor this API" }).click();
  await dialog().getByLabel("Monitor name").fill("Example health");
  await dialog().getByRole("combobox", { name: "Saved monitoring request" }).locator(`option[value="${request}"]`).waitFor({ state: "attached" });
  assert.equal(await dialog().getByRole("combobox", { name: "Saved monitoring request" }).inputValue(), request);
  await dialog().getByRole("button", { name: "Create monitor" }).click();
  await details.getByRole("heading", { name: "Example health" }).waitFor();
  const [monitor] = await sql`SELECT id FROM "HealthMonitor" WHERE "workspaceId"=${workspace}::uuid AND "projectId"=${project}::uuid`;
  assert.equal((await fetch(`${origin}/api/workspace/monitors?project=${otherProject}&id=${monitor.id}`, { headers })).status, 404);
  const checkRows = () => sql`SELECT id,"healthOutcome","certificateExpiresAt","historyId",trigger, message FROM "ScheduleRun"
    WHERE "scheduleId"=${monitor.id}::uuid AND "workspaceId"=${workspace}::uuid ORDER BY "intendedAt", id`;
  async function check(expected, total) {
    await button("Check now").click();
    const result = await until(async () => {
      const rows = await checkRows();
      return rows.length === total && rows.at(-1).healthOutcome ? rows.at(-1) : false;
    });
    assert.equal(result.healthOutcome, expected, result.message);
    console.log("Check", total, result.healthOutcome);
    await button("Refresh").click();
    return result;
  }
  const live = await check("PASS", 1);
  if (verifyTls) {
    assert.ok(live.certificateExpiresAt && +new Date(live.certificateExpiresAt) > Date.now(), "Expected the leaf certificate from the validated HTTPS request");
    console.log("Verified live HTTPS certificate expiry.");
  }
  await button("Monitor options").click();
  await page.getByRole("menuitem", { name: "Edit monitor" }).click();
  await dialog().getByLabel("Monitor name").fill("Edited Example health");
  await dialog().getByRole("combobox", { name: "Monitor target type" }).selectOption("standalone");
  await dialog().getByLabel("Target URL").fill("https://example.com/");
  await button("Save monitor").click();
  await details.getByRole("heading", { name: "Edited Example health" }).waitFor();

  await fixtureState(503);
  await check("FAIL", 2);
  await details.getByText("Degraded", { exact: true }).waitFor();
  await check("FAIL", 3);
  await details.getByText("Ongoing outage", { exact: true }).waitFor();
  const [incidents] = await sql`SELECT count(*)::int AS count FROM "HealthIncident" WHERE "monitorId"=${monitor.id}::uuid AND "resolvedAt" IS NULL`;
  assert.equal(incidents.count, 1);
  await fixtureState(200);
  await check("PASS", 4);
  await sql`UPDATE "TestSchedule" SET "nextRunAt"=now()-interval '2 seconds' WHERE id=${monitor.id}::uuid AND "workspaceId"=${workspace}::uuid`;
  const recovered = await until(async () => {
    const rows = await checkRows();
    assert.ok(rows.length <= 5, "Both workers dispatched the same health occurrence");
    return rows.length === 5 && rows.at(-1).healthOutcome && rows.at(-1);
  });
  assert.equal(recovered.healthOutcome, "PASS");
  assert.equal(recovered.trigger, "clock");
  await button("Refresh").click();
  await details.getByText("Recovered", { exact: true }).waitFor();
  const [events] = await sql`SELECT count(*)::int AS count FROM "HealthEvent" e JOIN "HealthIncident" i ON i.id=e."incidentId" WHERE i."monitorId"=${monitor.id}::uuid`;
  assert.equal(events.count, 2);
  const metrics = await (await fetch(`${origin}/api/workspace/monitors?project=${project}&id=${monitor.id}&hours=168`, { headers })).json();
  assert.equal(metrics.monitor.uptime, 60);
  assert.equal(metrics.metrics.successes, 3);
  assert.equal(metrics.metrics.failures, 2);
  assert.equal(metrics.metrics.activeIncidents, 0);
  assert.equal(metrics.metrics.resolvedIncidents, 1);
  assert.equal(metrics.retained.uptime, 60);
  assert.ok(metrics.incidents[0].durationMs > 0);
  assert.ok(metrics.metrics.p50 > 0);
  assert.equal(metrics.metrics.p95, null);
  assert.equal(metrics.metrics.p99, null);
  assert.equal(metrics.trend.length, 48);
  await details.getByText(/Daily summaries since/).click();
  await details.getByRole("group", { name: "Response time in milliseconds" }).waitFor();
  await page.getByRole("combobox", { name: "Monitoring date range" }).selectOption("720");
  await details.getByText("Recovered", { exact: true }).waitFor();
  console.log("Verified 60% availability, latency samples and incident totals.");

  await button("Pause").click();
  await button("Resume").waitFor();
  await sql`UPDATE "TestSchedule" SET "nextRunAt"=now()-interval '2 seconds' WHERE id=${monitor.id}::uuid AND "workspaceId"=${workspace}::uuid`;
  await wait(2500);
  assert.equal((await checkRows()).length, 5);
  await button("Resume").click();
  await button("Pause").waitFor();
  await button("Monitor options").click();
  await page.getByRole("menuitem", { name: "Edit monitor" }).click();
  await dialog().getByText("Maintenance window", { exact: true }).click();
  const datetime = (minutes) => {
    const date = new Date(Date.now() + minutes * 60_000);
    return new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  await dialog().getByLabel("Starts (local time)").fill(datetime(-2));
  await dialog().getByLabel("Ends (local time)").fill(datetime(20));
  await button("Save monitor").click();
  await details.getByText("Maintenance", { exact: true }).first().waitFor();
  assert.equal(await button("Check now").isDisabled(), true);
  await sql`UPDATE "TestSchedule" SET "nextRunAt"=now()-interval '2 seconds' WHERE id=${monitor.id}::uuid AND "workspaceId"=${workspace}::uuid`;
  const skipped = await until(async () => (await checkRows()).find(({ healthOutcome }) => healthOutcome === "MAINTENANCE"));
  assert.equal(skipped.historyId, null);

  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, colorScheme === "dark");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 850 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await details.getByRole("heading", { name: "Edited Example health" }).waitFor();
      console.log("Layout", colorScheme, width, await details.evaluate((element) => getComputedStyle(element).backgroundColor));
    }
  }
  await details.getByRole("button", { name: "Open History" }).first().click();
  await page.getByText("Intended execution", { exact: true }).waitFor();
  const [history] = await sql`SELECT source,"httpStatus" FROM "TestRun" WHERE id=${live.historyId}::uuid AND "projectId"=${project}::uuid`;
  assert.equal(history.source, "MONITORING");
  assert.equal(history.httpStatus, 200);
  await nav.getByRole("button", { name: "Monitoring", exact: true }).click();
  await button("Edited Example health").click();
  await details.getByRole("heading", { name: "Edited Example health" }).waitFor();
  await button("Monitor options").click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await details.getByRole("heading", { name: "Edited Example health copy" }).waitFor();
  await button("Resume").waitFor();
  await button("Monitor options").click();
  await page.getByRole("menuitem", { name: "Rename monitor" }).click();
  await dialog().getByLabel("Monitor name").fill("Paused copy");
  await button("Save name").click();
  await details.getByRole("heading", { name: "Paused copy" }).waitFor();
  await button("Monitor options").click();
  await page.getByRole("menuitem", { name: "Delete monitor" }).click();
  await button("Confirm").click();
  await button("Paused copy").waitFor({ state: "hidden" });
  await button("Edited Example health").click();
  await details.getByRole("heading", { name: "Edited Example health" }).waitFor();
  await button("Monitor options").click();
  await page.getByRole("menuitem", { name: "Delete monitor" }).click();
  await button("Confirm").click();
  await page.getByText("No monitors yet", { exact: true }).waitFor();
  const [retained] = await sql`SELECT count(*)::int AS count FROM "TestRun" WHERE "projectId"=${project}::uuid AND source='MONITORING'`;
  assert.equal(retained.count, 5);
  console.log("PASS Chromium saved and standalone monitor, controlled failures and recovery, single recurring check, pause/resume, maintenance, History, archive and responsive Light/Dark.");
} catch (error) {
  console.error(error.message.slice(0, 650), error.stack?.split("\n").find((line) => line.includes("health-monitoring.mjs:")));
  throw error;
} finally {
  await browser?.close();
  for (const worker of workers) {
    if (worker.exitCode === null && worker.signalCode === null) {
      const exited = new Promise((resolve) => worker.once("exit", resolve));
      worker.kill();
      await exited;
    }
  }
  if (seeded) {
    await sql.transaction([
      sql`DELETE FROM "CiWorker" WHERE "workspaceId"=${workspace}::uuid`,
      sql`DELETE FROM "CiJob" WHERE "workspaceId"=${workspace}::uuid AND "projectId"=${project}::uuid`,
      sql`DELETE FROM "OutboundExecution" WHERE "workspaceId"=${workspace}::uuid AND "userId"=${actor}::uuid`,
      sql`DELETE FROM "OutboundRate" WHERE "key"=ANY(${["start:workspace:", "hop:workspace:", "ci:enqueue:workspace:", "monitor:workspace:"].map((prefix) => prefix + workspace)
        .concat(["start:account:", "hop:account:"].map((prefix) => prefix + actor))}::text[])`,
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
      sql`DELETE FROM "User" WHERE id=${actor}::uuid`,
    ]);
    const [check] = await sql`SELECT count(*)::int AS count FROM "Workspace" WHERE id=${workspace}::uuid`;
    assert.equal(check.count, 0);
    console.log("Disposable monitor, incident and worker fixtures removed.");
  }
  await rm(fixture, { force: true });
  await rmdir(fixtureFolder);
}
