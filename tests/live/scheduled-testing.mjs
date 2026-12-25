/** Purpose: Checks rendered schedules and two isolated workers using disposable development records. */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const host = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
const direct = new URL(process.env.DIRECT_URL), pool = new URL(process.env.DATABASE_URL);
assert.equal(direct.hostname, host);
assert.equal(pool.hostname.replace("-pooler.", "."), host);
assert.equal(direct.pathname, pool.pathname);
const sql = neon(direct.href);
const [actor, workspace, project, request] = Array.from({ length: 4 }, randomUUID);
const token = randomBytes(32).toString("base64url");
const origin = "http://127.0.0.1:32246";
const monitorPolicies = process.argv.includes("--monitor-policies");
const policies = monitorPolicies || process.argv.includes("--worker-policies");
const headers = { Origin: origin, Cookie: "studio-session=" + token, "X-Studio-Workspace": workspace,
  "X-Studio-Request": "1", "Content-Type": "application/json" };
const send = (data) => fetch(`${origin}/api/workspace/schedules`, { method: "POST", headers, body: JSON.stringify({ projectId: project, ...data }) });
let browser, seeded = false;
const workers = [];

async function until(fn) {
  for (let i = 0; i < 45; i++) {
    const value = await fn();
    if (value) return value;
    await wait(550);
  }
  throw new Error("Timed out waiting for the disposable schedule worker.");
}

async function verifyWorkerPolicies() {
  const [schedule, cancelled, recovered] = Array.from({ length: 3 }, randomUUID);
  const purpose = monitorPolicies ? "MONITOR" : "TESTING";
  const source = monitorPolicies ? "MONITORING" : "SCHEDULED";
  // Synthetic claims have no runnable payload, and these jobs never submit a request to the network.
  await sql.transaction([
    sql`INSERT INTO "TestSchedule" (id,"workspaceId","projectId","actorId",name,"targetKind","targetId","targetName","targetRevision",cadence,
      "intervalMinutes",timezone,anchor,"missedPolicy","updatedAt",purpose) VALUES (${schedule},${workspace},${project},${actor},'Policy fixture','requests',${request},'Example',
      'fixture','interval',60,'UTC',now(),'skip',now(),${purpose})`,
    ...(monitorPolicies ? [sql`INSERT INTO "HealthMonitor" (id,"workspaceId","projectId",endpoint,checks,"timeoutMs","failureLimit","recoveryLimit",failures)
      VALUES (${schedule},${workspace},${project},'GET https://example.com/','{"statuses":[200],"assertions":[]}',10000,2,2,1)`] : []),
    sql`INSERT INTO "ScheduleRun" (id,"workspaceId","projectId","scheduleId","scheduleName","scheduleRevision","targetRevision","intendedAt",trigger,attempt,state,purpose)
      VALUES (${cancelled},${workspace},${project},${schedule},'Policy fixture',1,'fixture',now(),'manual',0,'QUEUED',${purpose}),
             (${recovered},${workspace},${project},${schedule},'Policy fixture',1,'fixture',now(),'clock',0,'RUNNING',${purpose})`,
    sql`INSERT INTO "CiJob" (id,"workspaceId","projectId","idempotencyKey","inputDigest",source,input,state,"leaseUntil","expiresAt")
      VALUES (${cancelled},${workspace},${project},${cancelled},'',${source},'{}','QUEUED',now()+interval '1 hour',now()+interval '10 minutes'),
             (${recovered},${workspace},${project},${recovered},'',${source},'{}','RUNNING',now()+interval '10 minutes',now()+interval '10 minutes')`,
  ]);
  const require = createRequire(import.meta.url);
  const { writeSchedule } = require("../../src/services/schedules.ts");
  const { writeMonitor } = require("../../src/services/monitors.ts");
  const scope = { workspaceId: workspace, projectId: project, actorId: actor };
  const { workspaceDb } = require("../../src/lib/db.ts");
  try {
    await (monitorPolicies ? writeMonitor : writeSchedule)(scope, { action: "cancel", id: schedule, revision: 1, runId: cancelled });
    const [blocked] = await sql`SELECT state,"healthOutcome" FROM "ScheduleRun" WHERE id=${cancelled}::uuid`;
    assert.equal(blocked.state, "CANCELLED");
    if (monitorPolicies) {
      assert.equal(blocked.healthOutcome, "CANCELLED");
      await assert.rejects(writeSchedule(scope, { action: "delete", id: schedule, revision: 1 }), { status: 404 });
      await sql`UPDATE "WorkspaceMember" SET role='EDITOR' WHERE "workspaceId"=${workspace}::uuid AND "userId"=${actor}::uuid`;
      await assert.rejects(writeMonitor(scope, { action: "create", name: "Write fixture", standalone: { method: "POST", url: "https://example.com/" },
        intervalMinutes: 60, timeoutMs: 10000, failureLimit: 2, recoveryLimit: 2, statuses: [200], allowWrites: true }), { status: 403 });
    }
    const authorize = () => sql`SELECT studio_outbound_authorized(${actor}::uuid, ${workspace}::uuid, ${recovered}::uuid, ${project}::uuid) AS allowed`;
    const [valid] = await authorize();
    assert.equal(valid.allowed, true);
    await sql`UPDATE "WorkspaceMember" SET role='VIEWER' WHERE "workspaceId"=${workspace}::uuid AND "userId"=${actor}::uuid`;
    const [revoked] = await authorize();
    assert.equal(revoked.allowed, false);
    if (monitorPolicies) await assert.rejects(writeMonitor(scope, { action: "resume", id: schedule, revision: 1 }), { status: 403 });
    await sql`UPDATE "CiJob" SET "leaseUntil"=now()-interval '1 minute' WHERE id=${recovered}::uuid AND "workspaceId"=${workspace}::uuid`;
    const run = await until(async () => {
      const [row] = await sql`SELECT state,message,"healthOutcome" FROM "ScheduleRun" WHERE id=${recovered}::uuid AND "workspaceId"=${workspace}::uuid`;
      return row?.state === "ERROR" && row;
    });
    assert.match(run.message, /outcome is uncertain/);
    const [retry] = await sql`SELECT "retryAt" FROM "TestSchedule" WHERE id=${schedule}::uuid`;
    assert.equal(retry.retryAt, null);
    if (monitorPolicies) {
      assert.equal(run.healthOutcome, "UNKNOWN");
      const [totals] = await sql`SELECT sum(unknown)::int AS unknown, sum(failures)::int AS failures FROM "HealthDaily" WHERE "monitorId"=${schedule}::uuid`;
      assert.deepEqual(totals, { unknown: 2, failures: 0 });
      const [incident] = await sql`SELECT count(*)::int AS count FROM "HealthIncident" WHERE "monitorId"=${schedule}::uuid`;
      assert.equal(incident.count, 0);
      console.log("PASS monitor isolation, write permission, unknown samples and no false incident.");
    }
    console.log("PASS disposable queued cancellation, live lease authorization and revocation, and worker recovery without replay.");
  } finally { await workspaceDb().$disconnect(); }
}

try {
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${actor},${`schedule-${actor}@example.test`},'Schedule fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${actor},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'Schedule verification','TEAM',now())`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${actor},'OWNER')`,
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'Schedule project',now())`,
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES (${request},${project},'Example request','GET','https://example.com/',10000,'{"headers":[],"queries":[],"auth":{"type":"none"}}',now())`,
    sql`INSERT INTO "WorkspaceAi" ("workspaceId",enabled,model,"updatedAt") VALUES (${workspace},true,'fixture/structured-test:free',now())`,
  ]);
  seeded = true;
  for (let i = 0; i < 2; i++) workers.push(spawn(process.execPath, ["--dns-result-order=ipv4first", "--conditions=react-server", "--import=tsx", "scripts/ci-worker.ts"], {
    env: { ...process.env, STUDIO_CI_WORKSPACE_SCOPE: workspace, NODE_ENV: "development" }, stdio: "inherit", windowsHide: true,
  }));
  await until(async () => {
    assert.ok(workers.every(({ exitCode }) => exitCode === null), "A scoped worker stopped before showing readiness");
    const [row] = await sql`SELECT count(*)::int AS count FROM "CiWorker" WHERE "workspaceId"=${workspace}::uuid AND "readyUntil">now()`;
    return row.count === 2;
  });
  if (policies) await verifyWorkerPolicies();
  else {
    const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
    browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    await context.addCookies([{ url: origin, name: "studio-session", value: token, httpOnly: true }]);
    const page = await context.newPage();
    page.setDefaultTimeout(24_000);
    await page.routeWebSocket(/\/_next\/webpack-hmr/, () => {});
    const button = (name) => page.getByRole("button", { name, exact: true });
    const dialog = () => page.getByRole("dialog");
    const details = page.getByRole("region", { name: "Schedule details" });
    const nav = page.getByRole("navigation", { name: "Studio navigation" });
    await page.goto(`${origin}/?${new URLSearchParams({ workspace, project, view: "schedules" })}`, { waitUntil: "domcontentloaded" });
    await button("Create schedule").click();
    await dialog().getByLabel("Schedule name").fill("Example schedule");
    await dialog().getByRole("combobox", { name: "Saved target", exact: true }).selectOption(request);
    await dialog().getByRole("button", { name: "Preview next runs" }).click();
    await dialog().getByRole("status").waitFor();
    await dialog().getByRole("button", { name: "Create schedule", exact: true }).click();
    await details.getByRole("heading", { name: "Example schedule" }).waitFor();
    await button("Schedule options").click();
    await page.getByRole("menuitem", { name: "Edit schedule" }).click();
    await dialog().getByLabel("Schedule name").fill("Edited example schedule");
    await dialog().getByRole("combobox", { name: "Schedule frequency" }).selectOption("cron");
    await dialog().getByLabel("Cron expression").fill("0 9 * * 1-5");
    await dialog().getByLabel("Timezone").fill("America/New_York");
    await button("Save schedule").click();
    await details.getByRole("heading", { name: "Edited example schedule" }).waitFor();
    await button("Run now").click();
    const [schedule] = await sql`SELECT id FROM "TestSchedule" WHERE "projectId"=${project}::uuid`;
    const triggered = await until(async () => {
      const [row] = await sql`SELECT id,state,"historyId" FROM "ScheduleRun" WHERE "scheduleId"=${schedule.id}::uuid AND trigger='manual'`;
      if (row?.state === "ERROR" || row?.state === "FAILED") throw new Error(`Run Now ended in ${row.state}.`);
      return row?.state === "PASSED" && row;
    });
    await button("Refresh").click();
    await details.getByRole("button", { name: "Open History" }).click();
    await page.getByText("Intended execution", { exact: true }).waitFor();
    const [history] = await sql`SELECT source,"httpStatus","ciMetadata" FROM "TestRun" WHERE id=${triggered.historyId}::uuid AND "projectId"=${project}::uuid`;
    assert.equal(history.source, "SCHEDULED");
    assert.equal(history.httpStatus, 200);
    assert.equal(history.ciMetadata.scheduleId, schedule.id);
    await nav.getByRole("button", { name: "Schedules", exact: true }).click();
    await button("Edited example schedule").click();
    await button("Pause").click();
    await button("Resume").waitFor();
    await sql`UPDATE "TestSchedule" SET "nextRunAt"=now()-interval '10 seconds' WHERE id=${schedule.id}::uuid AND "workspaceId"=${workspace}::uuid`;
    await wait(2400);
    const [paused] = await sql`SELECT count(*)::int AS count FROM "ScheduleRun" WHERE "scheduleId"=${schedule.id}::uuid AND trigger='clock'`;
    assert.equal(paused.count, 0);
    await button("Resume").click();
    await button("Pause").waitFor();
    await sql`UPDATE "TestSchedule" SET "nextRunAt"=now()-interval '5 seconds' WHERE id=${schedule.id}::uuid AND "workspaceId"=${workspace}::uuid`;
    await until(async () => {
      const rows = await sql`SELECT state FROM "ScheduleRun" WHERE "scheduleId"=${schedule.id}::uuid AND trigger='clock'`;
      assert.ok(rows.length <= 1, "Both scoped workers dispatched the same occurrence");
      if (rows[0]?.state === "ERROR") throw new Error("The recurring fixture job failed.");
      return rows[0]?.state === "PASSED";
    });
    await button("Refresh").click();
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 820 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await details.getByRole("heading", { name: "Edited example schedule" }).waitFor();
      }
    }
    await button("Schedule options").click();
    await page.getByRole("menuitem", { name: "Delete schedule" }).click();
    await button("Confirm").click();
    await page.getByText("No schedules yet").waitFor();
    const [retained] = await sql`SELECT count(*)::int AS count FROM "TestRun" WHERE "projectId"=${project}::uuid AND source='SCHEDULED'`;
    assert.equal(retained.count, 2);
    const old = await send({ action: "run", id: schedule.id, revision: 1, operation: randomUUID() });
    assert.equal(old.status, 404);

    await nav.getByRole("button", { name: "Manage", exact: true }).click();
    await button("AI").click();
    await page.getByText("Studio workspace", { exact: true }).waitFor();
    await button("Test saved connection").click();
    await page.getByText("OpenRouter accepted the saved credential.", { exact: true }).waitFor();
    await button("AI Testing Assistant").click();
    const assistant = page.getByRole("complementary", { name: "AI Testing Assistant" });
    await page.getByRole("textbox", { name: "Message Assistant" }).fill("Explain a synthetic response");
    await page.getByRole("checkbox", { name: /Share this message/ }).check();
    await assistant.getByRole("button", { name: "Send", exact: true }).click();
    await assistant.getByLabel("Assistant reply in progress").waitFor();
    await assistant.getByText("Reply ready", { exact: true }).waitFor();
    console.log("PASS scoped workers, Chromium schedules CRUD and preview, Run Now, pause and recurrence, History retention, Light/Dark layouts and incremental Assistant output.");
  }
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
      sql`DELETE FROM "AiUsage" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${actor}::uuid`,
      sql`DELETE FROM "CiWorker" WHERE "workspaceId"=${workspace}::uuid`,
      sql`DELETE FROM "CiJob" WHERE "workspaceId"=${workspace}::uuid AND "projectId"=${project}::uuid`,
      sql`DELETE FROM "OutboundExecution" WHERE "workspaceId"=${workspace}::uuid AND "userId"=${actor}::uuid`,
      sql`DELETE FROM "OutboundRate" WHERE "key"=ANY(${["start:workspace:", "hop:workspace:", "ci:enqueue:workspace:", "schedule:workspace:"].map((prefix) => prefix + workspace)
        .concat(["start:account:", "hop:account:"].map((prefix) => prefix + actor))}::text[])`,
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
      sql`DELETE FROM "User" WHERE id=${actor}::uuid`,
    ]);
    const [remaining] = await sql`SELECT count(*)::int AS count FROM "Workspace" WHERE id=${workspace}::uuid`;
    assert.equal(remaining.count, 0);
    console.log("Disposable schedule, AI and worker fixtures removed.");
  }
}
