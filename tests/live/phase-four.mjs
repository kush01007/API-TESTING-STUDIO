/** Purpose: Exercises Phase 4 in Chromium against explicitly authorized disposable Neon records. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const direct = new URL(process.env.DIRECT_URL);
const pooled = new URL(process.env.DATABASE_URL);
assert.ok(process.env.STUDIO_NEON_VERIFY_HOST, "Set the authorized Neon hostname explicitly");
assert.equal(direct.hostname === process.env.STUDIO_NEON_VERIFY_HOST, true, "Unexpected direct endpoint");
assert.equal(pooled.hostname.replace("-pooler.", ".") === direct.hostname && pooled.pathname === direct.pathname, true, "Database URLs must target the same branch and database");
const sql = neon(direct.href);
const require = createRequire(import.meta.url);
const { hashPassword } = require("../../src/lib/security/password.ts");
const { chromium } = await import(pathToFileURL(require.resolve(process.env.STUDIO_PLAYWRIGHT_MODULE || "playwright")).href);
const output = resolve(process.env.STUDIO_PHASE4_ARTIFACTS ?? join(tmpdir(), "api-studio-phase-four"));
const origin = "http://127.0.0.1:3000";
assert.ok(await fetch(`${origin}/design-preview`).then((reply) => reply.ok), "Start the local development server first");
const tag = randomUUID();
const owner = randomUUID();
const viewer = randomUUID();
const team = randomUUID();
const project = randomUUID();
const teamProject = randomUUID();
const invitation = randomUUID();
const email = (id) => `phase4-${id}@example.test`;
const token = () => randomBytes(32).toString("base64url");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const password = token();
const ownerToken = token();
const viewerToken = token();
const secondOwnerToken = token();
const secret = token();
const button = (page, name) => page.getByRole("button", { name, exact: true });
const workspaceUrl = (workspace, projectId, view) => `${origin}/?${new URLSearchParams({ workspace, project: projectId, view })}`;
const section = (page, name) => button(page.getByRole("navigation", { name: "Settings sections" }), name);
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });

async function visible(locator) {
  await locator.waitFor({ state: "visible" });
}

async function action(page, name, item) {
  await button(page, name).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

async function named(page, title, value, submit) {
  const modal = dialog(page, title);
  await modal.getByRole("textbox", { name: "Name" }).fill(value);
  await button(modal, submit).click();
  await modal.waitFor({ state: "hidden" });
}

const failures = [];
async function check(label, run) {
  if (process.env.STUDIO_PHASE4_EXECUTION_ONLY === "1" && !label.startsWith("Environments CRUD") && !label.startsWith("Active environment")) return;
  try {
    await run();
    console.log(`PASS ${label}`);
  } catch (error) {
    failures.push(label);
    console.error(`FAIL ${label}: ${String(error.message).split("\n").slice(0, 5).join("\n")}`);
  }
}

let browser, seeded = false;
try {
  await mkdir(output, { recursive: true });
  const hash = await hashPassword(password);
  await sql.transaction([
    ...[owner, viewer].map((id) => sql`insert into "User" ("id","email","name","passwordHash","emailVerifiedAt","updatedAt") values (${id},${email(id)},${id === owner ? "Phase Four Owner" : "Phase Four Viewer"},${hash},now(),now())`),
    sql`insert into "Workspace" ("id","name","type","updatedAt") values (${owner},'Phase Four Personal','PERSONAL',now()),(${viewer},'Phase Four Viewer Personal','PERSONAL',now()),(${team},'Phase Four Team','TEAM',now())`,
    sql`insert into "WorkspaceMember" ("workspaceId","userId","role") values (${owner},${owner},'OWNER'),(${viewer},${viewer},'OWNER'),(${team},${owner},'OWNER'),(${team},${viewer},'VIEWER')`,
    sql`insert into "Project" ("id","workspaceId","name","updatedAt") values (${project},${owner},'Commerce API',now()),(${teamProject},${team},'Team fixture project',now())`,
    sql`insert into "WorkspaceInvitation" ("id","workspaceId","email","role","invitedById","tokenHash","expiresAt") values (${invitation},${team},${email(tag)},'VIEWER',${owner},${digest(tag)},now()+interval '1 hour')`,
    ...[[owner, ownerToken], [owner, secondOwnerToken], [viewer, viewerToken]].map(([id, session]) =>
      sql`insert into "Session" ("id","userId","tokenHash","expiresAt") values (${randomUUID()},${id},${digest(session)},now()+interval '1 hour')`),
  ]);
  seeded = true;
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  async function session(value, viewport = { width: 1366, height: 900 }) {
    const context = await browser.newContext({ viewport });
    await context.addCookies([{ name: "studio-session", value, url: origin, httpOnly: true }]);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    return page;
  }
  const page = await session(ownerToken);
  await page.goto(workspaceUrl(owner, project, "projects"));
  await visible(page.getByText("Commerce API", { exact: true }).first());
  const outsider = await session(viewerToken);
  const otherDevice = await session(secondOwnerToken);
  const environmentUrl = workspaceUrl(owner, project, "environments");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  let environmentId;

  await check("Environments CRUD, masked editing, draft guard, keyboard menus, reload and encrypted storage", async () => {
    await page.goto(environmentUrl);
    await visible(page.getByText("No environments", { exact: true }));
    await page.screenshot({ path: join(output, "workbench-empty-initial.png") });
    await button(page.locator(".dp-page-heading:visible"), "New environment").click();
    await named(page, "New environment", "Staging", "Create");
    await button(page, "Add variable").click();
    await page.getByRole("textbox", { name: "Variable 1 name" }).fill("baseUrl");
    await page.getByRole("textbox", { name: "Base URL" }).fill("http://127.0.0.1:4000");
    await button(page, "Add variable").click();
    await page.getByRole("textbox", { name: "Variable 2 name" }).fill("apiToken");
    await page.getByRole("button", { name: /^Type for apiToken:/ }).click();
    await page.getByRole("menuitemradio", { name: "Secret", exact: true }).click();
    const input = page.getByLabel("Value for apiToken");
    assert.equal(await input.getAttribute("type"), "password");
    await input.fill(secret);
    await button(page, "Save variables").click();
    await visible(page.getByText("Environment saved.", { exact: true }));
    assert.equal(await input.inputValue(), "");
    assert.match(await input.getAttribute("placeholder"), /Stored secret/);
    await button(page, "Set active").click();
    await visible(button(page, "Active environment"));
    const [record] = await sql`select "id", "variables"::text not like ${`%${secret}%`} as masked,
      exists (select 1 from jsonb_array_elements("variables"->'entries') as entry
        where entry->>'type'='secret' and length(entry->'encrypted'->>'data') > 0) as encrypted
      from "Environment" where "projectId"=${project} and "name"='Staging'`;
    assert.equal(record.masked, true);
    assert.equal(record.encrypted, true);
    environmentId = record.id;
    const menu = button(page, "Actions for Staging");
    await menu.focus();
    await menu.press("ArrowDown");
    await page.keyboard.press("Escape");
    assert.equal(await menu.evaluate((node) => node === document.activeElement), true);
    await menu.click();
    await page.getByRole("heading", { name: "Environment explorer" }).click();
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    await action(page, "Actions for Staging", "Rename");
    await named(page, "Rename environment", "Local staging", "Rename");
    await action(page, "Actions for Local staging", "Duplicate");
    await named(page, "Duplicate environment", "Disposable copy", "Duplicate");
    assert.equal(await input.getAttribute("placeholder"), "Value required");
    await page.getByRole("textbox", { name: "Base URL" }).fill("discard me");
    await visible(page.getByText("Unsaved changes", { exact: true }));
    page.once("dialog", (prompt) => prompt.dismiss());
    await page.getByRole("button", { name: /Local staging.*Active/ }).click();
    assert.equal(await page.getByRole("textbox", { name: "Base URL" }).inputValue(), "discard me");
    page.once("dialog", (prompt) => prompt.accept());
    await button(page, "Discard changes").click();
    assert.equal(await page.getByRole("textbox", { name: "Base URL" }).inputValue(), "http://127.0.0.1:4000");
    await action(page, "Actions for Disposable copy", "Delete");
    await button(dialog(page, "Delete environment?"), "Delete environment").click();
    await visible(page.getByText("Environment deleted.", { exact: true }));
    await page.reload();
    await page.getByRole("button", { name: /Local staging.*Active/ }).click();
    assert.match(await input.getAttribute("placeholder"), /Stored secret/);
    assert.equal(await input.inputValue(), "");
    await page.setViewportSize({ width: 390, height: 844 });
    const table = page.getByRole("region", { name: "Environment variables" });
    await table.hover();
    await page.mouse.wheel(300, 0);
    await page.waitForFunction(() => document.querySelector('[aria-label="Environment variables"]')?.scrollLeft > 0);
    assert.equal(await page.evaluate(() => window.scrollX), 0);
    await button(page, "Clear active").click();
    await visible(button(page, "Set active"));
    await button(page, "Set active").click();
    await visible(button(page, "Active environment"));
    await page.setViewportSize({ width: 1366, height: 900 });
  });

  await check("Active environment resolves in live Send, Regression, Tests and Workflows", async () => {
    assert.ok(environmentId, "Complete the environment fixture first");
    await page.goto(workspaceUrl(owner, project, "request"));
    await button(page, "New request").last().click();
    await page.getByRole("textbox", { name: "Request URL" }).fill("{{baseUrl}}/api/products");
    await visible(page.getByText(/Resolved URL/));
    const execution = page.waitForResponse((reply) => reply.url().endsWith("/api/playground/request") && reply.request().method() === "POST");
    await page.locator("#dp-send").click();
    assert.equal((await (await execution).json()).statusCode, 200);
    await button(page.getByRole("navigation", { name: "Request tools" }), "Regression").click();
    await button(page, "Capture baseline").click();
    await visible(page.getByText("Trusted baseline captured.", { exact: true }));
    await button(page, "Run and compare").click();
    await visible(page.getByText("Breaking 0", { exact: false }));
    const headers = { origin, "x-studio-request": "1", "x-studio-workspace": owner, "x-studio-project": project, "x-studio-environment": environmentId };
    const request = { method: "GET", url: "{{baseUrl}}/api/products" };
    const config = { request, successStatus: 200, fields: [] };
    const generated = await page.request.post(`${origin}/api/playground/tests/generate`, { headers, data: config });
    assert.equal(generated.status(), 200);
    const run = await page.request.post(`${origin}/api/playground/tests/run`, { headers, data: { config } });
    assert.equal(run.status(), 200);
    assert.equal((await run.json()).results[0].response.statusCode, 200);
    const chain = await page.request.post(`${origin}/api/playground/workflows/run`, { headers, data: {
      timeoutMs: 10000, steps: [{ id: "products", name: "Products", request, assertions: [{ type: "status", expected: 200 }] }],
    } });
    assert.equal(chain.status(), 200);
    assert.equal((await chain.json()).steps[0].status, "PASS");
  });

  await check("Personal Manage, grouped navigation, profile persistence, preferences and password validation", async () => {
    await page.goto(workspaceUrl(owner, project, "projects"));
    await button(page, "Manage").click();
    await visible(section(page, "General"));
    assert.equal(await section(page, "Members").count(), 0);
    await page.reload();
    await visible(section(page, "General"));
    await section(page, "Profile").click();
    await page.getByRole("textbox", { name: /Display name/ }).fill("Phase Four Updated");
    await button(page, "Save profile").click();
    await visible(page.getByText("Display name saved.", { exact: true }));
    const [user] = await sql`select "name" from "User" where "id"=${owner} and "email"=${email(owner)}`;
    assert.equal(user.name, "Phase Four Updated");
    await section(page, "Authentication").click();
    await visible(page.getByText("Manage how you sign in to the studio."));
    await section(page, "Security").click();
    await page.getByLabel("Current password", { exact: true }).fill(password);
    await page.getByLabel("New password", { exact: true }).fill("invalid");
    await page.getByLabel("Confirm new password", { exact: true }).fill("invalid");
    await button(page, "Change password").click();
    await visible(page.getByText("Use a password between 15 and 256 characters.", { exact: true }));
    await section(page, "Editor").click();
    await visible(page.getByRole("button", { name: /^Auto Save mode:/ }));
    await section(page, "Appearance").click();
    await page.getByRole("button", { name: /^Color theme:/ }).click();
    await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  });

  await check("Team owner and viewer permissions, persistent rename, membership role/removal, invitation cancellation and activity", async () => {
    const url = workspaceUrl(team, teamProject, "settings");
    await outsider.goto(url);
    await visible(section(outsider, "Members"));
    assert.equal(await section(outsider, "Invitations").count(), 0);
    await outsider.goto(workspaceUrl(team, teamProject, "environments"));
    await visible(outsider.getByText("No environments", { exact: true }));
    assert.equal(await button(outsider, "New environment").count(), 0);
    const denied = await outsider.request.post(`${origin}/api/workspace/environments`, {
      headers: { origin, "x-studio-request": "1", "x-studio-workspace": team }, data: { projectId: teamProject, name: "Denied" },
    });
    assert.equal(denied.status(), 403);
    await page.goto(url);
    await page.getByRole("textbox", { name: "Workspace name" }).fill("Phase Four Updated Team");
    await button(page, "Save name").click();
    await visible(page.getByText("Workspace name saved.", { exact: true }));
    await section(page, "Members").click();
    await page.getByRole("searchbox", { name: "Find members" }).fill("Viewer");
    await page.getByRole("button", { name: /^Role for Phase Four Viewer:/ }).click();
    await page.getByRole("menuitemradio", { name: "Editor", exact: true }).click();
    await visible(page.getByText("Member role updated.", { exact: true }));
    await section(page, "Invitations").click();
    await button(page, "Cancel invitation").click();
    await button(dialog(page, "Cancel invitation?"), "Cancel invitation").click();
    await visible(page.getByText("No pending invitations", { exact: true }));
    await section(page, "Activity").click();
    await visible(page.getByRole("table"));
    await section(page, "Members").click();
    await button(page, "Remove").click();
    await button(dialog(page, "Remove Phase Four Viewer?"), "Remove").click();
    await visible(page.getByText("Member removed.", { exact: true }));
    const [result] = await sql`select count(*)::int as count from "WorkspaceMember" where "workspaceId"=${team} and "userId"=${viewer}`;
    assert.equal(result.count, 0);
  });

  await check("Light/Dark desktop and narrow comparisons for environment and settings panes", async () => {
    assert.ok(environmentId, "Complete the populated fixture first");
    const report = [];
    for (const [layout, viewport] of [["desktop", { width: 1366, height: 900 }], ["narrow", { width: 390, height: 844 }]]) {
      for (const theme of ["light", "dark"]) {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.evaluate(() => localStorage.clear());
        for (const [screen, workbench, preview] of [
          ["environment", environmentUrl, `${origin}/design-preview?view=environments`],
          ["general", workspaceUrl(team, teamProject, "settings"), `${origin}/design-preview?view=workspace`],
          ["members", workspaceUrl(team, teamProject, "settings"), `${origin}/design-preview?view=members`],
          ["empty-invitations", workspaceUrl(team, teamProject, "settings"), `${origin}/design-preview?view=invitations`],
          ["empty-environment", workspaceUrl(team, teamProject, "environments"), `${origin}/design-preview?view=environments`],
        ]) {
          for (const [surface, url] of [["workbench", workbench], ["preview", preview]]) {
            await page.goto(url);
            if (screen === "environment") {
              const row = surface === "workbench" ? /Local staging.*Active/ : /Staging.*Active/;
              await page.getByRole("button", { name: row }).click();
              await visible(page.getByRole("textbox", { name: "Base URL", exact: true }));
            } else if (screen === "members") {
              if (surface === "workbench") await section(page, "Members").click();
              await visible(page.getByRole("table").first());
            } else if (screen === "empty-invitations") {
              if (surface === "workbench") await section(page, "Invitations").click();
              else {
                await action(page, "Actions for alex.morgan@example.test", "Cancel invitation");
                await button(page.getByRole("dialog"), "Cancel invitation").click();
              }
              await visible(page.getByText("No pending invitations", { exact: true }));
            } else if (screen === "general") await visible(page.getByRole("textbox", { name: /Workspace name/ }));
            if (screen === "empty-environment" && surface === "preview") {
              for (const name of ["Local development", "Staging", "Production"]) {
                const trigger = button(page, `Actions for ${name}`);
                if (!await trigger.count()) continue;
                await action(page, `Actions for ${name}`, "Delete");
                await button(page.getByRole("dialog"), "Delete environment").click();
              }
            }
            const pane = page.locator(".dp-workpane:visible").first();
            await visible(pane);
            if (screen === "empty-environment") await visible(page.getByText("No environments", { exact: true }));
            const measured = await pane.evaluate((node) => {
              const style = getComputedStyle(node);
              return { background: style.backgroundColor, border: style.borderColor, radius: style.borderRadius,
                documentOverflow: document.documentElement.scrollWidth - innerWidth };
            });
            assert.ok(measured.documentOverflow <= 1, `${screen} ${surface} overflow`);
            if (surface === "workbench" && layout === "narrow") {
              const grid = page.locator(".dp-workgrid:visible").first();
              assert.equal(await grid.evaluate((node) => getComputedStyle(node).alignContent), "start");
            }
            report.push({ screen, surface, theme, layout, ...measured });
            await page.screenshot({ path: join(output, `${surface}-${screen}-${layout}-${theme}.png`), fullPage: true });
          }
        }
      }
    }
    for (const entry of report.filter(({ surface }) => surface === "workbench")) {
      const reference = report.find(({ screen, layout, theme, surface }) => surface === "preview" && screen === entry.screen && layout === entry.layout && theme === entry.theme);
      for (const property of ["background", "border", "radius"]) assert.equal(entry[property], reference[property], `${entry.screen} ${property}`);
    }
    await writeFile(join(output, "presentation.json"), JSON.stringify(report, null, 2));
  });

  await check("Password change and all-session revocation on disposable accounts", async () => {
    await outsider.goto(workspaceUrl(viewer, teamProject, "account"));
    await section(outsider, "Security").click();
    const newPassword = token();
    await outsider.getByLabel("Current password", { exact: true }).fill(password);
    await outsider.getByLabel("New password", { exact: true }).fill(newPassword);
    await outsider.getByLabel("Confirm new password", { exact: true }).fill(newPassword);
    await button(outsider, "Change password").click();
    await outsider.waitForURL(/\/login\?password=changed/);
    await page.goto(workspaceUrl(owner, project, "account"));
    await section(page, "Sessions").click();
    await button(page, "Sign out all sessions").click();
    await button(dialog(page, "Sign out all sessions?"), "Sign out all sessions").click();
    await page.waitForURL(/\/login/);
    await otherDevice.goto(workspaceUrl(owner, project, "projects"));
    await otherDevice.waitForURL(/\/login/);
  });
  assert.deepEqual(errors, [], "Workbench emitted browser runtime errors");
} finally {
  try { await browser?.close(); }
  finally {
    if (seeded) {
      await sql.transaction([
        sql`delete from "Workspace" where "id" in (${owner},${viewer},${team})`,
        sql`delete from "User" where ("id"=${owner} and "email"=${email(owner)}) or ("id"=${viewer} and "email"=${email(viewer)})`,
      ]);
      const [remaining] = await sql`select ((select count(*) from "Workspace" where "id" in (${owner},${viewer},${team})) + (select count(*) from "User" where "id" in (${owner},${viewer})))::int as count`;
      assert.equal(remaining.count, 0);
      console.log("PASS cleaned up and verified removal of all Phase 4 fixture records");
    }
  }
}
assert.deepEqual(failures, [], "Phase 4 verification failures");
