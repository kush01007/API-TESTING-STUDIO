/** Purpose: Verifies source discovery, viewer restrictions, review and native suite imports in disposable development records. */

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
const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);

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
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1360, height: 768 }, colorScheme: "light" });
  const page = await context.newPage();
  page.setDefaultTimeout(35000);
  await page.routeWebSocket(/\/_next\/webpack-hmr/, () => {});
  page.on("response", (response) => {
    if (response.status() >= 400 && response.url().includes("/api/workspace/")) console.log(new URL(response.url()).pathname, response.status());
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");

  await context.addCookies([{ url: origin, name: "studio-session", value: token, httpOnly: true }]);
  const source = "const app = express();\napp.get('/health', (req, res) => res.status(200).json({ok:true}));";
  const check = async (user, projectId) => fetch(origin + "/api/workspace/source", {
    method: "POST", headers: { origin, cookie: "studio-session=" + user, "x-studio-workspace": workspace, "x-studio-request": "1", "content-type": "application/json" },
    body: JSON.stringify({ action: "analyze", projectId, source: "Smoke", files: [{ path: "api.ts", text: source }] }),
  });
  assert.equal((await check(viewerToken, project)).status, 403);
  assert.equal((await check(token, randomUUID())).status, 404);
  await page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view: "openapi" }), { waitUntil: "domcontentloaded" });
  await button("Source Code").click();
  await page.locator('.dp-source-code .cm-content').fill(source);
  await button("Analyze Source").click();
  await button("Review").click();
  await dialog.getByLabel("Expected status", { exact: true }).fill("200");
  await button("Generate Tests").click();
  await button("Approve request and tests").click();
  await button("Import selected (1)").click();
  await button("Open request").waitFor();
  const [row] = await sql`SELECT id,url,config FROM "SavedRequest" WHERE "projectId"=${project}::uuid`;
  assert.equal(row.url, "{{baseUrl}}/health");
  assert.equal(row.config.discovery.key, "GET /health");
  assert.equal((await sql`SELECT count(*)::int AS count FROM "TestSuite" WHERE "requestId"=${row.id}::uuid`)[0].count, 1);
  console.log("PASS source import, review, native request and test suite.");
  await button("Re-analyze Source").click();
  await page.getByText(/Unchanged/).first().waitFor();
  await page.getByText(/Matching request/).waitFor();
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme });
    for (const width of [390, 1360]) {
      await page.setViewportSize({ width, height: 830 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
  }
  await button("Review").click();
  await button("Approve request").click();
  assert.ok(await button("Import selected (1)").isDisabled());
  console.log("PASS duplicate protection, re-analysis, scoped authorization and responsive layouts.");
} catch (error) {
  console.error(error.message.slice(0, 400), error.stack?.split("\n").find((line) => line.includes("source-discovery.mjs:")));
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
