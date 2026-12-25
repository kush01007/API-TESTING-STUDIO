/** Purpose: Verifies rendered Assistant interactions using a fixture provider and disposable development records. */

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
const token = randomBytes(32).toString("base64url");
const origin = "http://127.0.0.1:32236";
const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
const headers = { origin, cookie: "studio-session=" + token, "x-studio-workspace": workspace, "x-studio-request": "1", "content-type": "application/json" };
const api = (params) => fetch(`${origin}/api/workspace/assistant?${new URLSearchParams(params)}`, { headers });
let browser, seeded = false;

try {
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${actor},${`assistant-${actor}@example.test`},'Assistant fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${actor},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'Assistant verification','TEAM',now())`,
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
  const panel = page.getByRole("complementary", { name: "AI Testing Assistant" });
  const send = panel.getByRole("button", { name: "Send", exact: true });
  const composer = page.getByRole("textbox", { name: "Message Assistant" });
  const consent = page.getByRole("checkbox", { name: /Share this message/ });
  const url = `${origin}/?${new URLSearchParams({ workspace, project, view: "request" })}`;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator(`#dp-resource-${request}`).click({ noWaitAfter: true });
  await button("Request options").click();
  await page.getByRole("menuitem", { name: "Improve request" }).click();
  await panel.waitFor();
  await button("Remove Example request").waitFor();
  await button("Attach context").click();
  await page.getByLabel("Resource type", { exact: true }).selectOption("request");
  await page.getByLabel("Resource", { exact: true }).selectOption(request);
  await button("Add resource").click();
  await button("Done").click();
  await composer.fill("Review my fixture request. token=fixture-private-key");
  assert.equal(await send.isDisabled(), true);
  await consent.check();
  await send.click();
  await panel.getByText("Receiving and checking the model response", { exact: true }).waitFor();
  await panel.getByText("The fixture request is ready for review.", { exact: true }).waitFor();
  const [chat] = await sql`SELECT id,turns FROM "AiConversation" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${actor}::uuid`;
  assert.ok(chat.turns[0].attachments.some((item) => item.id === request));
  assert.ok(!JSON.stringify(chat).includes("fixture-private-key"));
  assert.equal((await api({ project: otherProject, id: chat.id })).status, 404);

  await button("Review proposal").click();
  await page.getByRole("checkbox", { name: "I reviewed the proposed resource." }).check();
  await button("Apply to project").click();
  await panel.getByText("Assistant health check saved as a new project resource.").waitFor();
  const [created] = await sql`SELECT name,url FROM "SavedRequest" WHERE "projectId"=${project}::uuid AND name='Assistant health check'`;
  assert.equal(created.url, "{{baseUrl}}/health");

  await composer.fill("Please wait for cancellation");
  await consent.check();
  await send.click();
  await panel.getByText("Receiving and checking the model response", { exact: true }).waitFor();
  await button("Stop generation").click();
  await panel.getByText("Generation stopped.", { exact: true }).waitFor();
  for (let attempt = 0; attempt < 12; attempt++) {
    const [usage] = await sql`SELECT state FROM "AiUsage" WHERE "workspaceId"=${workspace}::uuid ORDER BY "openedAt" DESC LIMIT 1`;
    if (usage?.state === "cancelled") break;
    if (attempt === 11) assert.equal(usage?.state, "cancelled");
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await button("AI Testing Assistant").click();
  await button("Chat history").click();
  await page.getByRole("button", { name: /Review my fixture request/ }).click();
  await panel.getByText("The fixture request is ready for review.", { exact: true }).waitFor();
  assert.equal(await panel.getByText("Please wait for cancellation", { exact: true }).count(), 0);
  await button("Conversation options").click();
  await page.getByRole("menuitem", { name: "Rename chat" }).click();
  await page.getByLabel("Conversation title").fill("Reviewed health check");
  await button("Save title").click();
  await button("Chat history").click();
  await button("Reviewed health check").waitFor();

  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [1360, 390]) {
      await page.setViewportSize({ width, height: 820 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const bounds = await panel.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      await composer.focus();
      assert.equal(await composer.evaluate((node) => node === document.activeElement), true);
    }
  }
  await button("Close Assistant").click();
  await button("AI Testing Assistant").click();
  await panel.getByText("The fixture request is ready for review.", { exact: true }).waitFor();
  await button("Conversation options").click();
  await page.getByRole("menuitem", { name: "Delete chat" }).click();
  await button("Delete chat").click();
  await panel.getByText("How can I help test this API?").waitFor();
  assert.equal((await api({ project, id: chat.id })).status, 404);
  console.log("PASS Chromium contextual entry, consent, scoped attachments, SSE delivery, proposal application, cancellation, reload, rename, delete and desktop/narrow Light and Dark layouts.");
} finally {
  await browser?.close();
  if (seeded) {
    await sql.transaction([
      sql`DELETE FROM "AiUsage" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${actor}::uuid`,
      sql`DELETE FROM "AiDraft" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${actor}::uuid`,
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
      sql`DELETE FROM "User" WHERE id=${actor}::uuid`,
    ]);
    const [check] = await sql`SELECT count(*)::int AS count FROM "Workspace" WHERE id=${workspace}::uuid`;
    assert.equal(check.count, 0);
    console.log("Disposable Assistant fixtures removed.");
  }
}
