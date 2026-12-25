/** Purpose: Exercises the rendered AI and cURL flows on authorized disposable development records. */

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
const [user, workspace, project, saved] = Array.from({ length: 4 }, randomUUID);
const session = randomBytes(32).toString("base64url");
const email = `ai-fixture-${user}@example.test`;
const origin = "http://127.0.0.1:32226";
const settingsOnly = process.argv.includes("--settings-only");
const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
let browser;
let seeded = false;
const headers = { origin, cookie: "studio-session=" + session, "x-studio-workspace": workspace,
  "x-studio-request": "1", "content-type": "application/json" };

try {
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${user},${email},'AI fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${user},${createHash("sha256").update(session).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'AI verification','TEAM',now())`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${user},'OWNER')`,
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'AI verification project',now())`,
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES
      (${saved},${project},'Example request','GET','https://example.com/',10000,'{"headers":[],"queries":[],"auth":{"type":"none"}}',now())`,
  ]);
  seeded = true;
  const route = "/api/workspace/ai";
  assert.equal((await fetch(origin + route)).status, 401);
  const get = await fetch(origin + route, { headers });
  assert.equal((await get.json()).workspaceEnabled, false);
  const denied = await fetch(origin + route, { method: "POST", headers: { ...headers, origin: "http://invalid.example.test" },
    body: JSON.stringify({ action: "settings" }) });
  assert.equal(denied.status, 403);
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: "light" });
  await context.addCookies([{ url: origin, name: "studio-session", value: session, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.routeWebSocket(/\/_next\/webpack-hmr/, () => {});
  const action = (name) => page.getByRole("button", { name, exact: true });
  const navigate = (view) => page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view }), { waitUntil: "domcontentloaded" });
  await navigate("settings");
  await action("AI").click({ noWaitAfter: true });
  await page.getByRole("checkbox", { name: "Enable AI for this workspace" }).check();
  await action("Discover models").click();
  await page.getByRole("combobox", { name: "OpenRouter model" }).selectOption("fixture/structured-test:free");
  await action("Save AI settings").click();
  await page.getByText("AI settings saved.").waitFor();
  await action("Test saved connection").click();
  await page.getByText("OpenRouter accepted the saved credential.").waitFor();
  if (settingsOnly) {
    const key = "fixture-workspace-openrouter-key";
    await page.getByLabel("Replace workspace API key").fill(key);
    await action("Save AI settings").click();
    await page.getByText("Workspace key configured", { exact: true }).waitFor();
    const [row] = await sql`SELECT "encryptedKey" FROM "WorkspaceAi" WHERE "workspaceId"=${workspace}::uuid`;
    assert.ok(row.encryptedKey.data);
    assert.equal(JSON.stringify(row.encryptedKey).includes(key), false);
    await page.getByRole("checkbox", { name: "Remove workspace key and use the platform credential" }).check();
    await action("Save AI settings").click();
    await page.getByText("Platform-managed", { exact: true }).waitFor();
    await navigate("request");
    await page.locator(`#dp-resource-${saved}`).click({ noWaitAfter: true });
    await action("Request options").click();
    await page.getByRole("menuitem", { name: "Generate tests with AI" }).click();
    await action("Generate AI tests").waitFor();
    assert.equal(await action("Generate AI tests").isDisabled(), true);
    const submit = (overrides = {}) => fetch(origin + route, { method: "POST", headers, body: JSON.stringify({
      action: "generate", projectId: project, source: "request", categories: ["Happy path"], limit: 1,
      request: { url: "https://example.com/", method: "GET" }, consent: true, ...overrides,
    }) });
    assert.equal((await submit({ consent: false })).status, 400);
    assert.equal((await submit({ projectId: randomUUID() })).status, 404);
    await sql.transaction(Array.from({ length: 4 }, () => sql`INSERT INTO "AiUsage"
      (id,"workspaceId","actorId",model,"keyMode","expiresAt",state,microdollars)
      VALUES (${randomUUID()},${workspace},${user},'fixture','platform',now()+interval '1 minute','completed',0)`));
    assert.equal((await submit()).status, 429);
    console.log("PASS Chromium workspace-key encryption, removal, and contextual entry. Consent, project scope and usage-limit gates passed.");
  } else {
  await navigate("tests");
  await page.locator(`#dp-resource-${saved}`).click({ noWaitAfter: true });
  await page.getByRole("tab", { name: "AI generation", exact: true }).click();
  await page.getByRole("checkbox", { name: "I approve sharing this context with OpenRouter." }).check();
  await action("Generate AI tests").click();
  await action("Successful response").waitFor();
  await action("Edit case").click();
  const editor = page.getByRole("dialog", { name: "Edit proposed case" }).locator(".cm-content");
  await editor.fill(JSON.stringify({ name: "Edited success test", request: { url: "https://example.com/", method: "GET" },
    assertions: [{ type: "status", expected: 200 }] }));
  await action("Apply case edits").click();
  await page.getByRole("checkbox", { name: "Approve Edited success test" }).check();
  await action("Save approved cases").click();
  await page.getByRole("tab", { name: "Rule-based", exact: true }).and(page.locator('[aria-selected="true"]')).waitFor();
  await action("Edited success test").waitFor();
  const executed = page.waitForResponse((reply) => reply.url().endsWith("/api/playground/tests/run") && reply.status() === 200);
  await action("Run All Tests").click();
  assert.equal((await (await executed).json()).summary.passed, 1);
  await page.getByRole("tab", { name: "AI generation", exact: true }).click();
  await page.getByRole("combobox", { name: "Generation source" }).selectOption("source");
  await page.getByLabel("API base URL or variable").fill("https://example.com");
  await page.locator(".dp-ai-testing .cm-content").first().fill('const API_KEY = "fixture-private-key";\napp.get("/", (req, res) => res.status(200).json({ok:true}));');
  await page.getByRole("checkbox", { name: "I approve sharing this context with OpenRouter." }).check();
  await action("Generate AI tests").click();
  await page.getByText("Endpoint proposals", { exact: true }).waitFor();
  await page.getByRole("checkbox", { name: "Select endpoint 1" }).check();
  await action("Create selected requests").click();
  await page.getByText("1 requests added to Explorer.").waitFor();
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 850 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await navigate("openapi");
  await action("cURL").click();
  await page.locator(".cm-content").first().fill("curl https://example.com/ -H 'Authorization: Bearer fixture-private-key'");
  await action("Preview request").click();
  await page.getByText("Credential values were replaced with environment references.").waitFor();
  assert.equal(await page.locator(".cm-content").last().innerText().then((value) => value.includes("fixture-private-key")), false);
  await action("Save request").click();
  await page.getByText("Request saved to Explorer.").waitFor();
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await page.getByRole("menuitemradio", { name: "System", exact: true }).click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), null);
  console.log("PASS Chromium AI settings, current request, review/edit/save/run, pasted source, cURL import and responsive themes.");
  }
} finally {
  try { await browser?.close(); }
  finally {
    if (seeded) {
      await sql.transaction([
        sql`DELETE FROM "AiDraft" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${user}::uuid`,
        sql`DELETE FROM "AiUsage" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${user}::uuid`,
        sql`DELETE FROM "OutboundExecution" WHERE "workspaceId"=${workspace}::uuid AND "userId"=${user}::uuid`,
        sql`DELETE FROM "OutboundRate" WHERE "key"=ANY(${["start:workspace:"+workspace,"hop:workspace:"+workspace,"start:account:"+user,"hop:account:"+user]}::text[])`,
        sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid AND name='AI verification'`,
        sql`DELETE FROM "User" WHERE id=${user}::uuid AND email=${email}`,
      ]);
      console.log("PASS targeted disposable AI verification cleanup.");
    }
  }
}
