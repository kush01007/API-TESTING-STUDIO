/** Purpose: Verifies durable delivery, recipient scope and Workbench settings with disposable development fixtures. */

import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const host = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
const direct = new URL(process.env.DIRECT_URL), pool = new URL(process.env.DATABASE_URL);
assert.equal(direct.hostname, host);
assert.equal(pool.hostname.replace("-pooler.", "."), host);
assert.equal(direct.pathname, pool.pathname);
const sql = neon(direct.href);
const [actor, workspace, project, otherProject, request] = Array.from({ length: 5 }, randomUUID);
const viewer = randomUUID();
const token = randomBytes(32).toString("base64url");
const origin = "http://127.0.0.1:32256";
const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
const headers = { origin, cookie: "studio-session=" + token, "x-studio-workspace": workspace, "x-studio-request": "1", "content-type": "application/json" };

let browser, seeded = false;
const workers = [];
const folder = await mkdtemp(join(tmpdir(), "studio-alerts-"));
const file = join(folder, "outbox");
await writeFile(file, "");

try {
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${actor},${`assistant-${actor}@example.test`},'Assistant fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${actor},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'Assistant verification','TEAM',now())`,
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${viewer},${"viewer-"+viewer+"@example.test"},'Viewer fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${viewer},'VIEWER')`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${actor},'OWNER')`,
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'Assistant project',now()),(${otherProject},${workspace},'Different project',now())`,
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES (${request},${project},'Example request','GET','https://example.com/',10000,'{"headers":[],"queries":[],"auth":{"type":"none"}}',now())`,
    sql`INSERT INTO "WorkspaceAi" ("workspaceId",enabled,model,"updatedAt") VALUES (${workspace},true,'fixture/structured-test:free',now())`,
  ]);
  seeded = true;
  assert.equal((await fetch(`${origin}/api/workspace/assistant`)).status, 401);
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: "light" });
  await context.addCookies([{ url: origin, name: "studio-session", value: token, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  await page.routeWebSocket(/\/_next\/webpack-hmr/, () => {});
  const button = (name) => page.getByRole("button", { name, exact: true });
  const settings = page.getByRole("navigation", { name: "Settings sections" });
  const dialog = page.getByRole("dialog");
  const bell = page.locator(".dp-notification-bell");
  const event = (identity) => sql`SELECT studio_alert(${workspace}::uuid,${project}::uuid,${request}::uuid,NULL,${identity},'failure','warning','Fixture failure','Review the test run.') AS id`;
  const waitFor = async (fn) => {
    for (let n = 0; n < 55; n++) {
      const value = await fn();
      if (value) return value;
      await wait(450);
    }
    throw new Error("Timed out waiting for delivery state.");
  };
  page.setDefaultTimeout(40000);
  page.on("response", (response) => {
    if (response.status() >= 400 && response.url().includes("/api/workspace/")) console.log(new URL(response.url()).pathname, response.status());
  });
  const projects = page.waitForResponse((r) => r.url().endsWith("/api/workspace/projects"));
  await page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view: "settings" }), { waitUntil: "domcontentloaded" });
  if ((await projects).status() === 503) await button("Retry projects").click();
  await settings.getByRole("button", { name: "Notifications", exact: true }).click();
  await button("Delivery channels").click();
  await button("Add destination").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Fixture webhook");
  await dialog.getByLabel("Channel type").selectOption("webhook");
  await dialog.getByLabel("Webhook URL").fill("https://example.com/test/fixture-only");
  await dialog.getByLabel("Bearer token (optional)").fill("fixture-token");
  await dialog.getByRole("checkbox", { name: /authorize/ }).check();
  await dialog.getByRole("checkbox", { name: "Enabled" }).check();
  await button("Save destination").click();
  await button("Test delivery").click();
  await page.getByText(/Delivery queued/).waitFor();
  const stored = await sql`SELECT id,secret FROM "AlertChannel" WHERE "workspaceId"=${workspace}::uuid`;
  assert.equal(stored.length, 1);
  assert.ok(!JSON.stringify(stored).includes("fixture-token"));
  const response = await fetch(origin + "/api/workspace/notifications?settings=1", { headers });
  assert.equal(response.status, 200);
  assert.ok(!(await response.text()).includes("secret"));
  await button("Workspace alert rules").click();
  await button("Create rule").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Failure alerts");
  await dialog.getByRole("combobox", { name: "Project", exact: true }).selectOption(project);
  await dialog.getByRole("checkbox", { name: "Execution failure", exact: true }).check();
  await dialog.getByRole("checkbox", { name: "Fixture webhook", exact: true }).check();
  await button("Save rule").click();
  await button("Edit rule").click();
  await dialog.getByLabel("Cooldown (minutes)").fill("10");
  await button("Save rule").click();
  await page.getByText("Notification settings saved.", { exact: true }).waitFor();
  await button("Edit rule").waitFor();
  console.log("Saved an encrypted channel, tested delivery and edited a scoped rule.");
  const [first] = await event("failure:1");
  assert.equal((await event("failure:1"))[0].id, null);
  await event("failure:2");
  const rows = await sql`SELECT state,reason FROM "AlertDelivery" WHERE "workspaceId"=${workspace}::uuid ORDER BY "createdAt"`;
  assert.equal(rows.filter(({ state }) => state === "Pending").length, 2);
  assert.equal(rows.at(-1).reason, "Cooldown active");
  await sql`UPDATE "AlertRule" SET "mutedUntil"=now()+interval '1 hour' WHERE "workspaceId"=${workspace}::uuid`;
  await event("failure:3");
  assert.equal((await sql`SELECT reason FROM "AlertDelivery" WHERE "workspaceId"=${workspace}::uuid ORDER BY "createdAt" DESC LIMIT 1`)[0].reason, "Rule muted");
  await sql`UPDATE "AlertRule" SET "mutedUntil"=NULL WHERE "workspaceId"=${workspace}::uuid`;
  await sql`INSERT INTO "WorkspaceActivity" (id,"workspaceId","actorId",action,"resourceType","resourceId")
    VALUES (${randomUUID()},${workspace},${actor},'role changed','member',${viewer})`;
  await sql`INSERT INTO "TestRun" (id,"projectId","requestId",kind,status,"durationMs","startedAt","finishedAt")
    VALUES (${randomUUID()},${project},${request},'REQUEST','FAIL',50,now(),now())`;
  const [unread] = await sql`SELECT count(*)::int AS total FROM "NotificationInbox" WHERE "userId"=${actor}::uuid`;
  assert.equal(unread.total, 5);
  await bell.click();
  await button("View all notifications").click();
  await button("Mark all as read").click();
  await page.getByText("0 unread", { exact: true }).waitFor();
  const [viewerCount] = await sql`SELECT count(*)::int AS total FROM "NotificationInbox" WHERE "userId"=${viewer}::uuid AND "readAt" IS NULL`;
  assert.equal(viewerCount.total, 5);
  await button("Mark unread").first().click();
  await page.getByText("1 unread", { exact: true }).waitFor();
  await page.getByRole("combobox", { name: "Read state" }).selectOption("unread");
  await page.locator(".dp-inbox-item").first().click();
  await page.locator(".dp-history-overview").waitFor();
  console.log("Verified deduplication, cooldown, mute, independent read state and History navigation.");
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [1360, 390]) {
      await page.setViewportSize({ width, height: 820 });
      await bell.click();
      await button("View all notifications").waitFor();
      const bounds = await page.locator("#dp-notifications").boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.keyboard.press("Escape");
      await button("View all notifications").waitFor({ state: "hidden" });
    }
  }
  await page.setViewportSize({ width: 1360, height: 820 });
  await button("Manage").click();
  await settings.getByRole("button", { name: "AI", exact: true }).click();
  await page.getByRole("combobox", { name: "AI provider" }).selectOption("sandbase");
  await button("Save AI settings").click();
  await page.getByText(/SandBase has no verified endpoint/).waitFor();
  await page.getByRole("combobox", { name: "AI provider" }).selectOption("openrouter");
  await button("Save AI settings").click();
  await page.getByText("AI settings saved.", { exact: true }).waitFor();
  await button("Test saved connection").click();
  await page.getByText("The provider accepted the saved credential.").waitFor();
  await page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view: "request" }), { waitUntil: "domcontentloaded" });
  await page.locator(`#dp-resource-${request}`).click();
  await button("Request options").click();
  await page.getByRole("menuitem", { name: "Improve request" }).click();
  const panel = page.getByRole("complementary", { name: "AI Testing Assistant" });
  await page.getByRole("textbox", { name: "Message Assistant" }).fill("Review the sample request.");
  await page.getByRole("checkbox", { name: /Share this message/ }).check();
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await panel.getByText("The fixture request is ready for review.", { exact: true }).waitFor();
  await button("Review proposal").click();
  await page.getByRole("checkbox", { name: "I reviewed the proposed resource." }).check();
  await button("Apply to project").click();
  await panel.getByText("Assistant health check saved as a new project resource.").waitFor();
  const [usage] = await sql`SELECT state,tokens FROM "AiUsage" WHERE "workspaceId"=${workspace}::uuid ORDER BY "openedAt" DESC LIMIT 1`;
  assert.equal(usage.state, "completed");
  assert.equal(usage.tokens, 75);
  console.log("Verified both themes, provider switching, fixture streaming, proposal review and usage.");
  for (let n = 0; n < 2; n++) workers.push(spawn(process.execPath, ["--dns-result-order=ipv4first", "--conditions=react-server",
    "--import=./tests/live/mock-alerts.mjs", "--import=tsx", "scripts/ci-worker.ts"], {
    windowsHide: true, stdio: "inherit", env: { ...process.env, NODE_ENV: "development", STUDIO_ALERT_FIXTURE: file, STUDIO_CI_WORKSPACE_SCOPE: workspace }
  }));
  const pending = await waitFor(async () => {
    assert.ok(workers.every((worker) => worker.exitCode === null));
    const jobs = await sql`SELECT id,state,attempts,"dueAt" FROM "AlertDelivery" WHERE "workspaceId"=${workspace}::uuid AND state='Pending' AND attempts=1`;
    return jobs.length === 2 && jobs;
  });
  assert.ok(pending.every((job) => +new Date(job.dueAt) > Date.now()));
  await sql`UPDATE "AlertDelivery" SET "dueAt"=now() WHERE "workspaceId"=${workspace}::uuid AND state='Pending'`;
  await waitFor(async () => (await sql`SELECT id FROM "AlertDelivery" WHERE "workspaceId"=${workspace}::uuid AND state='Sent' AND attempts=2`).length === 2);
  const calls = (await readFile(file, "utf8")).trim().split("\n");
  assert.equal(calls.length, 4);
  assert.equal(calls.filter((id) => id === first.id).length, 2);
  await sql`UPDATE "AlertDelivery" SET state='Sending',"leaseUntil"=now()-interval '1 minute' WHERE "workspaceId"=${workspace}::uuid AND "eventId"=${first.id}::uuid`;
  await waitFor(async () => (await sql`SELECT id FROM "AlertDelivery" WHERE "workspaceId"=${workspace}::uuid AND state='Failed' AND reason LIKE 'Delivery outcome unknown%'`).length === 1);
  assert.equal((await readFile(file, "utf8")).trim().split("\n").length, 4);
  console.log("PASS two workers, webhook retries, lease recovery without replay and controlled delivery.");
} catch (error) {
  console.error(error.message.slice(0, 380), error.stack?.split("\n").find((line) => line.includes("notifications.mjs:")));
  throw error;
} finally {
  await browser?.close();
  for (const worker of workers) if (worker.exitCode === null && worker.signalCode === null) {
    const done = new Promise((resolve) => worker.once("exit", resolve)); worker.kill(); await done;
  }
  if (seeded) {
    await sql.transaction([
      sql`DELETE FROM "CiWorker" WHERE "workspaceId"=${workspace}::uuid`,
      sql`DELETE FROM "OutboundRate" WHERE "key"=${"alerts:workspace:" + workspace}`,
      sql`DELETE FROM "AiUsage" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${actor}::uuid`,
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
      sql`DELETE FROM "User" WHERE id IN (${actor}::uuid,${viewer}::uuid)`,
    ]);
    assert.equal((await sql`SELECT count(*)::int AS total FROM "Workspace" WHERE id=${workspace}::uuid`)[0].total, 0);
    console.log("Disposable notification fixtures removed.");
  }
  await rm(file, { force: true }); await rmdir(folder);
}
