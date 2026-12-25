/** Purpose: Verifies notification triggers, suppression, verified email and quotas without external delivery. */

import { createRequire } from "node:module";
import { mkdtemp, writeFile, readFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
let seeded = false;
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
  const require = createRequire(import.meta.url);
  const { workspaceDb } = require("../../src/lib/db.ts");
  const { deliverAlert } = require("../../src/services/alert-worker.ts");
  const { reserveAiUsage } = require("../../src/services/ai-settings.ts");
  const { changeNotifications } = require("../../src/services/notifications.ts");
  const { inWorkspace } = require("../../src/services/workspace-access.ts");
  const [schedule, incident, check, channel] = Array.from({ length: 4 }, randomUUID);
  const access = { id: workspace, userId: actor, role: "OWNER", type: "TEAM" };
  await inWorkspace(workspace, viewer, "view", async (tx, member) => {
    await assert.rejects(changeNotifications(tx, member, { action: "deleteChannel", id: channel }), { status: 403 });
    await changeNotifications(tx, member, { action: "preferences", enabled: true, email: false, timezone: "Asia/Kolkata", quietFrom: 0, quietTo: 1439 });
  });
  await sql.transaction([
    sql`INSERT INTO "NotificationPreference" ("workspaceId","userId",email) VALUES (${workspace},${actor},true)`,
    sql`INSERT INTO "AlertChannel" (id,"workspaceId","ownerId",name,kind,enabled) VALUES (${channel},${workspace},${actor},'Fixture','email',true)`,
    sql`INSERT INTO "AlertRule" (id,"workspaceId","ownerId",name,kinds,severity,"channelIds",cooldown)
      VALUES (${randomUUID()},${workspace},${actor},'Health',ARRAY['downtime','degraded','latency','certificate'],'info',ARRAY[${channel}::uuid],0)`,
    sql`INSERT INTO "TestSchedule" (id,"workspaceId","projectId","actorId",name,"targetKind","targetId","targetName","targetRevision",cadence,
      "intervalMinutes",timezone,anchor,"missedPolicy","updatedAt",purpose) VALUES (${schedule},${workspace},${project},${actor},'Monitor','requests',${request},'Example',
      'fixture','interval',60,'UTC',now(),'skip',now(),'MONITOR')`,
    sql`INSERT INTO "HealthMonitor" (id,"workspaceId","projectId",endpoint,checks,"timeoutMs","failureLimit","recoveryLimit","latencyMs")
      VALUES (${schedule},${workspace},${project},'GET https://example.com/','{"statuses":[200],"assertions":[]}',10000,2,2,50)`,
    sql`INSERT INTO "ScheduleRun" (id,"workspaceId","projectId","scheduleId","scheduleName","scheduleRevision","targetRevision","intendedAt",trigger,attempt,state,purpose)
      VALUES (${check},${workspace},${project},${schedule},'Monitor',1,'fixture',now(),'manual',0,'RUNNING','MONITOR')`,
    sql`UPDATE "ScheduleRun" SET "healthOutcome"='SLOW',"healthState"='DEGRADED',"responseMs"=100,"certificateExpiresAt"=now()+interval '2 days',
      state='PASSED',"finishedAt"=now() WHERE id=${check}::uuid`,
    sql`INSERT INTO "HealthIncident" (id,"monitorId","openingCheckId","openedAt","firstFailureAt",reason) VALUES (${incident},${schedule},${check},now(),now(),'Fixture')`,
    sql`INSERT INTO "HealthEvent" ("incidentId",kind) VALUES (${incident},'OPENED')`,
    sql`UPDATE "HealthIncident" SET "resolvedAt"=now(),resolution='RECOVERED',"closingCheckId"=${check}::uuid WHERE id=${incident}::uuid`,
    sql`INSERT INTO "HealthEvent" ("incidentId",kind) VALUES (${incident},'RECOVERED')`,
  ]);
  const kinds = await sql`SELECT kind FROM "NotificationEvent" WHERE "workspaceId"=${workspace}::uuid ORDER BY kind`;
  assert.deepEqual(kinds.map(({ kind }) => kind), ["certificate","degraded","downtime","latency","recovery"]);
  const quiet = await sql`SELECT e.kind FROM "NotificationInbox" i JOIN "NotificationEvent" e ON e.id=i."eventId" WHERE i."userId"=${viewer}::uuid`;
  assert.deepEqual(quiet.map(({ kind }) => kind), ["downtime"]);
  await sql`UPDATE "HealthMonitor" SET "maintenanceFrom"=now()-interval '1 minute',"maintenanceTo"=now()+interval '1 hour' WHERE id=${schedule}::uuid`;
  const signal = new AbortController().signal;
  assert.equal(await deliverAlert(workspace, signal), true);
  assert.equal((await sql`SELECT count(*)::int AS count FROM "AlertDelivery" WHERE "workspaceId"=${workspace}::uuid AND state='Suppressed'`)[0].count, 1);
  await sql`UPDATE "HealthMonitor" SET "maintenanceFrom"=NULL,"maintenanceTo"=NULL WHERE id=${schedule}::uuid`;
  const original = globalThis.fetch;
  try {
    process.env.STUDIO_CI_WORKSPACE_SCOPE = workspace;
    process.env.STUDIO_ALERT_FIXTURE = file;
    process.env.NODE_ENV = "development";
    process.env.BREVO_API_KEY = "fixture";
    process.env.BREVO_SENDER_EMAIL = "sender@example.test";
    process.env.BREVO_SENDER_NAME = "Fixture";
    await import("./mock-alerts.mjs");
    assert.equal(await deliverAlert(workspace, signal), true);
  } finally { globalThis.fetch = original; }
  assert.equal(await readFile(file, "utf8"), "email\n");
  await sql`UPDATE "WorkspaceMember" SET role='VIEWER' WHERE "workspaceId"=${workspace}::uuid AND "userId"=${actor}::uuid`;
  await deliverAlert(workspace, signal);
  assert.equal((await sql`SELECT count(*)::int AS count FROM "AlertDelivery" WHERE "workspaceId"=${workspace}::uuid AND state='Suppressed'`)[0].count, 2);
  await sql`UPDATE "WorkspaceMember" SET role='OWNER' WHERE "workspaceId"=${workspace}::uuid AND "userId"=${actor}::uuid`;
  for (let i = 0; i < 4; i++) await reserveAiUsage(access, "fixture", "platform", 0);
  for (let i = 0; i < 2; i++) await assert.rejects(reserveAiUsage(access, "fixture", "platform", 0), { status: 429 });
  assert.equal((await sql`SELECT count(*)::int AS count FROM "NotificationEvent" WHERE "workspaceId"=${workspace}::uuid AND kind='quota'`)[0].count, 1);
  console.log("PASS health triggers, quiet hours, maintenance, fixture email, role revocation and deduplicated quota.");
  await workspaceDb().$disconnect();
} finally {
  if (seeded) {
    await sql.transaction([
      sql`DELETE FROM "OutboundRate" WHERE "key"=${"alerts:workspace:" + workspace}`,
      sql`DELETE FROM "AiUsage" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${actor}::uuid`,
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
      sql`DELETE FROM "User" WHERE id IN (${actor}::uuid,${viewer}::uuid)`,
    ]);
    assert.equal((await sql`SELECT count(*)::int AS total FROM "Workspace" WHERE id=${workspace}::uuid`)[0].total, 0);
    console.log("Disposable event fixtures removed.");
  }
  await rm(file, { force: true }); await rmdir(folder);
}
