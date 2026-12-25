/** Purpose: Exercises authentication, workspace discovery and Workbench interactions in disposable development records. */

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
const [actor, workspace, project, otherProject, request] = Array.from({ length: 5 }, randomUUID);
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
    sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES (${request},${project},'Example request','GET','https://example.com/',10000,'{"headers":[],"queries":[],"auth":{"type":"none"}}',now())`,
    sql`INSERT INTO "WorkspaceAi" ("workspaceId",enabled,model,"updatedAt") VALUES (${workspace},true,'fixture/structured-test:free',now())`,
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
  const eventId = randomUUID();
  await sql.transaction([
    sql`INSERT INTO "NotificationEvent" (id,"workspaceId",identity,kind,severity,title,description) VALUES (${eventId},${workspace},${eventId},'recovery','info','Health fixture','The monitor reached its recovery threshold.')`,
    sql`INSERT INTO "NotificationInbox" ("eventId","userId") VALUES (${eventId},${actor})`,
  ]);
  const check = async () => {
    for(const scheme of ["dark","light"]) {
      await page.emulateMedia({colorScheme:scheme});
      for(const width of [390,1360]) {
        await page.setViewportSize({width,height:820});
        await page.waitForTimeout(100);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"overflow "+width);
      }
    }
  };
  await page.goto(origin+"/?"+new URLSearchParams({workspace,project,view:"projects"}),{waitUntil:"domcontentloaded"});
  await button("Open Team project").waitFor();
  await button("Grid view").click();
  await button("Private").click();
  await page.getByText("No matching projects").waitFor();
  await button("Team").click();
  await page.getByRole("searchbox",{name:"Search projects"}).fill("Team project");
  await check();
  await button("Open Team project").click();
  await page.locator("#dp-resource-"+request).click();
  await page.locator("#dp-request-url").waitFor();
  console.log("Projects passed");
  await page.locator(".dp-editor-nav").getByText("Assertions").click();
  await button("Add assertion").click();
  await page.getByRole("menuitem",{name:"HTTP status",exact:true}).click();
  await button("Duplicate assertion 1").click();
  await button("Delete assertion 2").click();
  await page.getByLabel("Expected value 1").fill("700");
  await page.getByText(/Enter an expected HTTP status/).waitFor();
  await page.getByLabel("Expected value 1").fill("200");
  await button("Save as test suite").click();
  await dialog.getByLabel("Suite name").fill("Smoke suite");
  await button("Duplicate test case").click();
  await button("Move up").click();
  await button("Delete test case").click();
  await button("Save test suite").click();
  await dialog.waitFor({state:"hidden"});
  await check();
  console.log("Assertions and visual suite passed");
  await page.locator(".dp-editor-nav").getByText("Tests").click();
  await button("Generate Tests").click();
  await page.getByRole("tab",{name:"Response",exact:true}).click();
  await page.getByText("Run this case to capture a response.").waitFor();
  await page.getByRole("tab",{name:"Assertions",exact:true}).click();
  await page.getByRole("tab",{name:"Request",exact:true}).click();
  await check();
  console.log("Testing passed");
  await page.locator("#dp-assistant-trigger").click();
  const panel=page.getByRole("complementary",{name:"AI Testing Assistant"});
  await panel.getByText("Studio AI",{exact:true}).waitFor();
  await panel.getByText("Review sharing").click();
  await button("Allow for this session").click();
  const composer=page.getByRole("textbox",{name:"Message Assistant"});
  await composer.fill("Explain HTTP 200");
  await composer.press("Shift+Enter");
  assert.ok((await composer.inputValue()).endsWith("\n"));
  await composer.press("Enter");
  await panel.getByText("The fixture request is ready for review.",{exact:true}).waitFor();
  await composer.fill("Explain HTTP 204");
  assert.ok(await panel.getByRole("button",{name:"Send",exact:true}).isEnabled());
  await button("Chat history").click();
  await page.getByRole("searchbox",{name:"Search conversations"}).fill("Explain");
  await check();
  await button("Close Assistant").click();
  console.log("Assistant passed");
  await page.locator(".dp-notification-bell").click();
  await page.getByText("Monitor recovered",{exact:true}).waitFor();
  await button("Unread").click();
  await button("Mark read Monitor recovered").click();
  await page.getByText("No matching notifications").waitFor();
  await button("View all notifications").click();
  await page.getByRole("searchbox",{name:"Find notifications"}).fill("Health fixture");
  await page.getByText("Monitor recovered",{exact:true}).waitFor();
  await check();
  console.log("Notifications passed");
} catch (error) {
  console.error(error.message.slice(0, 400), error.stack?.split("\n").find((line) => line.includes("task-two-check.mjs:")));
  throw error;
} finally {
  await browser?.close();
  if (seeded) {
    await sql.transaction([
      sql`DELETE FROM "AiUsage" WHERE "workspaceId"=${workspace}::uuid AND "actorId"=${actor}::uuid`,
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
      sql`DELETE FROM "User" WHERE id IN (${actor}::uuid,${viewer}::uuid)`,
    ]);
    assert.equal((await sql`SELECT count(*)::int AS count FROM "Workspace" WHERE id=${workspace}::uuid`)[0].count, 0);
    console.log("Disposable workspace fixtures removed.");
  }
}
