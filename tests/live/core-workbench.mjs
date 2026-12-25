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
  const nav = page.getByRole("navigation", { name: "Studio navigation" });
  const size = async (width, height) => {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Overflow at " + width);
  };
  const focused = process.argv.includes("--scroll-only");
  for (const path of focused || process.argv.includes("--workbench-only") ? [] : process.argv.includes("--validation") ? ["signup"] : ["login", "signup", "forgot-password", "reset-password"]) {
    await page.goto(origin + "/" + path, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { level: 1 }).waitFor();
    if (path === "signup") {
      await page.locator('input[name="name"]').fill("Example");
      await page.locator('input[name="email"]').fill("signup@example.test");
      const password = page.locator('input[name="password"]');
      await password.fill("short");
      await page.locator('input[name="confirmPassword"]').fill("short");
      await button("Create account").click();
      await page.locator("#account-field-error").waitFor();
      assert.equal(await password.getAttribute("aria-invalid"), "true");
      assert.ok(await password.evaluate((node) => node === document.activeElement));
      await password.fill("sample verification phrase");
      await page.locator("#account-field-error").waitFor({ state: "hidden" });
    }
    for (const scheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await size(1360, 768);
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2), "Desktop overflow on " + path);
      await size(390, 730);
    }
  }
  if (!focused && !process.argv.includes("--workbench-only")) console.log("Authentication layouts passed.");
  await size(1360, 850);
  await context.addCookies([{ url: origin, name: "studio-session", value: token, httpOnly: true }]);
  if (focused) {
    await sql`INSERT INTO "SavedRequest"(id,"projectId",name,"updatedAt") SELECT gen_random_uuid(),${project}::uuid,'Fixture '||n,now() FROM generate_series(1,40) n`;
    await page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view: "request" }), { waitUntil: "domcontentloaded" });
    const explorer = page.locator(".dp-tree");
    await button("Incomplete Fixture 40").waitFor();
    await explorer.hover();
    await page.mouse.wheel(0, 600);
    await page.waitForFunction(() => document.querySelector(".dp-tree").scrollTop > 0);
    await page.mouse.wheel(0, -1600);
    await page.waitForFunction(() => document.querySelector(".dp-tree").scrollTop === 0);
    await page.locator("#dp-resource-" + request).click();
    await page.locator("#dp-request-url").waitFor();
    const source = page.locator("#dp-resource-" + request);
    await button("New folder").click();
    await page.getByRole("textbox", { name: "Folder name" }).fill("Destination");
    await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
    await button("Destination").waitFor();
    await page.locator(".dp-tree-row[data-pending=true]").waitFor({ state: "detached" });
    await source.dragTo(button("Destination"));
    const destination = page.locator(".dp-tree-group").filter({ has: button("Destination") });
    await destination.locator("#dp-resource-" + request).waitFor();
    await button("Destination").click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await button("Destination").waitFor();
    await page.locator("#dp-request-url").waitFor();
    await page.waitForFunction(() => document.querySelector('[aria-label="Destination"]')?.getAttribute("aria-expanded") === "false");
    await button("Destination").click();
    await source.waitFor();
    await page.emulateMedia({ colorScheme: "dark" });
    await size(390, 770);
    await size(1360, 850);
    console.log("PASS Explorer scrolling, drag and drop, folder state restoration and responsive editor.");
  } else {
  await page.goto(origin + "/?" + new URLSearchParams({ workspace, view: "projects" }), { waitUntil: "domcontentloaded" });
  await button("Open Team project").waitFor();
  const create = async (name, team) => {
    await button("Create workspace").click();
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await dialog.getByLabel("Description").fill("Disposable workspace");
    if (team) await dialog.getByRole("radio", { name: /Team/ }).check();
    await dialog.getByRole("button", { name: "Create workspace" }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("region", { name: "Projects" }).getByText("No projects yet", { exact: true }).waitFor();
    const id = new URL(page.url()).searchParams.get("workspace");
    assert.notEqual(id, workspace);
    assert.ok((await sql`SELECT id FROM "Workspace" WHERE id=${id}::uuid AND name=${name}`).length);
    return id;
  };
  const privateId = await create("Private fixture", false);
  await page.locator(".dp-toast").getByText("Workspace created.").waitFor();
  await page.locator(".dp-toast").waitFor({ state: "hidden", timeout: 10000 });
  const denied = await fetch(origin + "/api/workspace/projects", { headers: { origin, cookie: "studio-session=" + viewerToken, "x-studio-workspace": privateId } });
  assert.equal(denied.status, 404);
  await page.locator("#dp-create-project").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Private project");
  assert.equal(await dialog.getByRole("combobox", { name: "Destination workspace" }).inputValue(), privateId);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await dialog.waitFor({ state: "hidden" });
  await button("Open Private project").waitFor();
  await button("All projects").click();
  await page.getByRole("combobox", { name: "Filter by workspace" }).selectOption(workspace);
  await page.getByRole("button", { name: /Team project.*First team/ }).click();
  await page.locator("#dp-resource-" + request).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("workspace"), workspace);
  console.log("Private isolation, workspace creation, toast dismissal and all-project navigation passed.");
  await page.locator("#dp-resource-" + request).click();
  await page.locator("#dp-request-url").waitFor();
  const divider = page.getByRole("separator", { name: "Resize request and response panels" });
  assert.equal(await divider.getAttribute("aria-valuenow"), "45");
  const box = await divider.boundingBox();
  await page.mouse.move(box.x + 30, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + 52, { steps: 6 });
  await page.mouse.up();
  const split = await divider.getAttribute("aria-valuenow");
  assert.ok(Number(split) > 45);
  await button("New folder").click();
  const field = page.getByRole("textbox", { name: "Folder name" });
  await field.fill("First folder");
  await field.press("Enter");
  const folder = button("First folder");
  await folder.waitFor();
  await page.locator(".dp-tree-row[data-pending=true]").waitFor({ state: "detached" });
  await folder.press("F2");
  const rename = page.getByRole("textbox", { name: "Rename folder" });
  await rename.dblclick();
  assert.ok(await rename.evaluate((node) => node.selectionEnd > node.selectionStart));
  await rename.press("Control+a");
  await rename.fill("Updated folder");
  await rename.press("Enter");
  await rename.waitFor({ state: "hidden" });
  await button("Updated folder").waitFor();
  await page.locator(".dp-tree-row[data-pending=true]").waitFor({ state: "detached" });
  await button("Updated folder").click({ button: "right" });
  await page.getByText("Duplicate", { exact: true }).click();
  await button("Updated folder (copy)").waitFor();
  await page.locator(".dp-tree-row[data-pending=true]").waitFor({ state: "detached" });
  await button("Updated folder").press("F2");
  await rename.fill("Discard this draft");
  await rename.press("Escape");
  await button("Updated folder").waitFor();
  await button("New request in explorer").click();
  const fieldRequest = page.getByRole("textbox", { name: "Request name" });
  await fieldRequest.fill("New saved request");
  await fieldRequest.press("Enter");
  await button("Incomplete New saved request").waitFor();
  await page.locator(".dp-tree-row[data-pending=true]").waitFor({ state: "detached" });
  await page.locator("#dp-request-url").waitFor();
  await page.waitForFunction(() => Array.from(Object.keys(localStorage)).some((k) => k.endsWith(".openTabs") && JSON.parse(localStorage[k]).ids.length === 2));
  const restored = page.waitForResponse((r) => r.url().includes("lookup=tabs"));
  await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal((await restored).status(), 200);
  await page.locator("#dp-request-url").waitFor();
  assert.equal(await divider.getAttribute("aria-valuenow"), split);
  assert.equal(await page.getByRole("tab", { name: /Example request/ }).count(), 1);
  console.log("Explorer naming, cancellation, resizing and batched tab restoration passed.");
  await nav.getByRole("button", { name: "Manage", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Editor", exact: true }).click();
  const number = page.locator("input[name=delay]");
  await number.focus();
  const previous = await number.inputValue();
  await number.hover();
  await page.mouse.wheel(0, -120);
  assert.equal(await number.inputValue(), previous);
  await number.focus();
  await number.press("ArrowUp");
  assert.equal(Number(await number.inputValue()), Number(previous) + 1);
  for (const scheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await size(390, 760);
    await size(1360, 850);
    const canvas = await page.locator(".dp-shell").evaluate((node) => getComputedStyle(node).backgroundColor);
    if (scheme === "dark") assert.equal(canvas, "rgb(20, 20, 20)");
  }
  await nav.getByRole("button", { name: "Projects", exact: true }).click();
  await create("Second team", true);
  await button("Invite members").click();
  await button("Invite member").click();
  await dialog.getByLabel("Email address").fill("link-" + viewer + "@example.test");
  await dialog.getByRole("button", { name: "Create link" }).click();
  await button("Copy invitation link").waitFor();
  assert.equal((await sql`SELECT count(*)::int AS count FROM "WorkspaceInvitation" WHERE "invitedById"=${actor}::uuid`)[0].count, 1);
  console.log("PASS numeric controls, Light/Dark responsive layouts and team invitation link.");
  }
} catch (error) {
  console.error(error.message.slice(0, 400), error.stack?.split("\n").find((line) => line.includes("core-workbench.mjs:")));
  throw error;
} finally {
  await browser?.close();
  if (seeded) {
    await sql.transaction([
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid OR (id IN (SELECT "workspaceId" FROM "WorkspaceMember" WHERE "userId"=${actor}::uuid AND role='OWNER') AND name IN ('Private fixture','Second team'))`,
      sql`DELETE FROM "User" WHERE id IN (${actor}::uuid,${viewer}::uuid)`,
    ]);
    assert.equal((await sql`SELECT count(*)::int AS count FROM "Workspace" WHERE id=${workspace}::uuid`)[0].count, 0);
    console.log("Disposable workspace fixtures removed.");
  }
}
