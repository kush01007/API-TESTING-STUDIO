/** Purpose: Measures scoped service latency on bounded, disposable development records. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { neon } from "@neondatabase/serverless";

const host = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
assert.ok(host && host.endsWith(".neon.tech"));
const direct = new URL(process.env.DIRECT_URL), pool = new URL(process.env.DATABASE_URL);
assert.equal(direct.hostname, host);
assert.equal(pool.hostname.replace("-pooler.", "."), host);
assert.equal(direct.pathname, pool.pathname);
const sql = neon(direct.href);
const [actor, workspace, project, otherProject] = Array.from({ length: 4 }, randomUUID);
const token = randomBytes(32).toString("base64url");
const load = createRequire(import.meta.url);
const { workspaceDb } = load("../../src/lib/db.ts");
const { listProjects } = load("../../src/services/project.service.ts");
const { listHistory } = load("../../src/services/history-query.ts");
const { executionAnalytics, analyticsScope } = load("../../src/services/execution-analytics.ts");
const { coverageDashboard, coverageScope } = load("../../src/services/coverage.ts");
const { historyFilters } = load("../../src/features/workspace/history-data.ts");
const db = workspaceDb();
const claimsOnly = process.env.STUDIO_CLAIMS_ONLY === "true";
const analyticsOnly = process.env.STUDIO_ANALYTICS_ONLY === "true";
const range = new URLSearchParams({ project, from: new Date(Date.now() - 86400000).toISOString(), to: new Date(Date.now() + 86400000).toISOString() });
let seeded = false;
try {
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${actor},${`assistant-${actor}@example.test`},'Assistant fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${actor},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'First team','TEAM',now())`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${actor},'OWNER')`,
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'Team project',now()),(${otherProject},${workspace},'Different project',now())`,


  ]);


  seeded = true;
  if (claimsOnly) {
    const { claimCiJob } = load("../../src/services/ci-jobs.ts");
    const ids = Array.from({ length: 4 }, randomUUID);
    await sql.transaction(ids.map((id) => sql`
      INSERT INTO "CiJob" (id,"workspaceId","projectId","idempotencyKey","inputDigest",source,input,"expiresAt")
      VALUES (${id},${workspace},${project},${id},'fixture','CLI','{}',now()+interval '1 minute')`));
    const samples = await Promise.all(ids.map(async () => {
      const start = performance.now();
      const job = await claimCiJob(workspace);
      return { id: job?.id, duration: Math.round(performance.now() - start) };
    }));
    assert.deepEqual(samples.map((row) => row.id).sort(), ids.sort());
    assert.equal(await claimCiJob(workspace), undefined);
    console.log("Four unique scoped claims (ms)", samples.map(({ duration }) => duration).sort((a,b) => a-b));
  } else {
  await sql.transaction([
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt")
      SELECT gen_random_uuid(),${project}::uuid,'Fixture '||i,'GET','http://127.0.0.1:4000/items/'||i,10000,
      jsonb_build_object('headers','[]'::jsonb,'queries','[]'::jsonb,'auth',jsonb_build_object('type','none'),'needsSecrets',false),now()
      FROM generate_series(1,400) i`,
    sql`INSERT INTO "TestRun" (id,"projectId","requestId",kind,status,"durationMs","startedAt",name,method,target,"httpStatus",evidence)
      SELECT gen_random_uuid(),r."projectId",r.id,'REQUEST','PASS',i * 5,now() - i * interval '1 minute',r.name,r.method,r.url,200,'{}'::jsonb
      FROM "SavedRequest" r CROSS JOIN generate_series(1,4) i WHERE r."projectId"=${project}::uuid`,
  ]);
  const samples = { catalog: [], history: [], analytics: [], coverage: [] };
  if (analyticsOnly) {
    const scope = analyticsScope(range);
    const empty = await executionAnalytics(db, workspace, { ...scope, projectId: otherProject });
    assert.equal(empty.total, 0);
    await assert.rejects(executionAnalytics(db, randomUUID(), scope), (error) => error.status === 404);
    console.log("Empty project and cross-workspace denial verified.");
  }
  for (let i=0; i<5; i++) {
    for (const [key, operation] of Object.entries({
      catalog: () => listProjects(db, workspace), history: () => listHistory(db, workspace, historyFilters(range)),
      analytics: () => executionAnalytics(db, workspace, analyticsScope(range)), coverage: () => coverageDashboard(db, workspace, coverageScope(range)),
    })) {
      if (analyticsOnly && key !== "analytics") continue;
      const start = performance.now();
      const result = await operation();
      samples[key].push(Math.round(performance.now()-start));
      if (key === "analytics") assert.equal(result.total, 1600);
      if (key === "catalog") assert.equal(result.find((p) => p.id === project).requests.length, 400);
      if (key === "coverage") assert.equal(result.endpoints.length, 400);
      if (key === "history") assert.ok(result.hasMore);
    }
  }
  for (const [name, times] of Object.entries(samples)) {
    if (!times.length) continue;
    times.sort((a,b) => a-b);
    console.log(name, "ms", { p50: times[2], p95: times[4], samples: times });
  }
  }
} catch (error) {
  console.error(error.name, error.code, error.stack?.split("\n").find((line) => line.includes("workbench-queries.mjs:")));
  process.exitCode = 1;
} finally {
  await db.$disconnect();
  if (seeded) {
    await sql.transaction([sql`DELETE FROM "CiJob" WHERE "workspaceId"=${workspace}::uuid`, sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`, sql`DELETE FROM "User" WHERE id=${actor}::uuid`]);
    console.log("Removed disposable fixture.");
  }
}
