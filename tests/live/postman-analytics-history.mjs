/** Purpose: Verifies the Postman import, Analytics charts and History interactions against disposable data. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";

const origin = "http://127.0.0.1:3000";
const sandbox = "http://127.0.0.1:4000";
const screenshots = join(tmpdir(), "api-studio-postman-analytics");
const designatedEndpoint = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
const direct = new URL(process.env.DIRECT_URL);
const pooled = new URL(process.env.DATABASE_URL);
assert.ok(direct.hostname === designatedEndpoint && pooled.hostname.replace("-pooler.", ".") === designatedEndpoint &&
  direct.pathname === pooled.pathname, "The pooled and direct URLs must point to the designated database");
assert.ok((await fetch(origin + "/design-preview")).ok, "Start the local development Workbench");
const sql = neon(direct.href);
const require = createRequire(import.meta.url);
const { chromium } = await import(pathToFileURL(require.resolve(process.env.STUDIO_PLAYWRIGHT_MODULE || "playwright")).href);
const [workspace, otherWorkspace, project, otherProject] = Array.from({ length: 4 }, () => randomUUID());
const people = ["OWNER", "VIEWER"].map((role) => {
  const id = randomUUID();
  return { role, id, email: "postman-verify-" + id + "@example.test", token: randomBytes(32).toString("base64url") };
});
const suffix = workspace.slice(0, 8);
const label = "Disposable Postman " + suffix;
const secret = "synthetic-" + randomBytes(12).toString("hex");
const collection = JSON.stringify({
  info: { name: "Imported examples", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
  auth: { type: "bearer", bearer: [{ key: "token", value: "{{apiToken}}" }] },
  item: [
    { name: "Z requests", item: [
      { name: "Imported products", request: { method: "POST", url: { raw: sandbox + "/api/products/:id?x=1&x=", query: [{ key: "x", value: "1" }, { key: "x", value: "" }, { key: "debug", value: "yes", disabled: true }],
        variable: [{ key: "id", value: "42" }] },
        header: [{ key: "Authorization", value: "Bearer " + secret, disabled: true }, { key: "x-local", value: "fixture" }],
        body: { mode: "raw", raw: '{"name":"fixture",\n  "password":"",\n  "value":1\n}', options: { raw: { language: "json" } } } },
        event: [{ listen: "test", script: { exec: ["Fixture script is omitted"] } }] },
      { name: "Blocked protocol", request: "ftp://example.test/" },
      { name: "A empty", item: [] },
    ] },
    { name: "Deselected folder", item: [{ name: "Omitted request", request: sandbox + "/api/products" }] },
  ],
});
const environment = JSON.stringify({ name: "Imported environment", _postman_variable_scope: "environment",
  values: [{ key: "apiToken", value: secret, type: "secret", enabled: true }, { key: "normal", value: "hello" }, { key: "off", value: "unused", enabled: false }] });
let browser;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const scope = (view, projectId = project) => origin + "/?" + new URLSearchParams({ view, workspace, project: projectId });

async function open(person, width = 1420, scheme = "light") {
  const context = await browser.newContext({ viewport: { width, height: 960 }, colorScheme: scheme, timezoneId: "America/New_York" });
  await context.addCookies([{ name: "studio-session", url: origin, value: person.token, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

function api(page, path, data, method = data ? "POST" : "GET", workspaceId = workspace) {
  return page.request.fetch(origin + "/api/workspace/" + path, { method, data,
    headers: { origin, "x-studio-request": "1", "x-studio-workspace": workspaceId } });
}

async function reply(response, status) {
  const value = await response.json();
  assert.equal(response.status(), status, value.message);
  return value;
}

async function dateRange(page, start, end) {
  await page.getByRole("heading", { name: "Execution Analytics", exact: true }).waitFor();
  await page.getByRole("combobox", { name: "Date range", exact: true }).selectOption("custom");
  await page.getByLabel("From", { exact: true }).fill(start);
  await page.getByLabel("Through", { exact: true }).fill(end);
  await button(page, "Apply range").click();
}

async function noOverflow(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const analytics = page.locator(".dp-page-host:has(> .dp-analytics-page):visible");
  if (await analytics.count()) {
    assert.ok(await analytics.evaluate((pane) => pane.scrollWidth - pane.clientWidth <= 1), "Analytics pane must fit its viewport");
  }
}

async function visit(page, path) {
  for (let attempt = 0; ; attempt++) {
    try { await page.goto(path, { waitUntil: "domcontentloaded" }); return; }
    catch (error) {
      if (attempt >= 2 || !String(error).includes("ERR_NETWORK_IO_SUSPENDED")) throw error;
    }
  }
}

try {
  await mkdir(screenshots, { recursive: true });
  await sql.transaction([
    ...people.map(({ id, email }) => sql`insert into "User" ("id","email","name","passwordHash","emailVerifiedAt","updatedAt")
      values (${id},${email},'Disposable import user','fixture-only',now(),now())`),
    sql`insert into "Workspace" ("id","name","type","updatedAt") values (${workspace},${label},'TEAM',now()),(${otherWorkspace},${label},'TEAM',now())`,
    ...people.map(({ id, role }) => sql`insert into "WorkspaceMember" ("workspaceId","userId","role") values (${workspace},${id},${role})`),
    ...people.map(({ id, token }) => sql`insert into "Session" ("id","userId","tokenHash","expiresAt") values
      (${randomUUID()},${id},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`),
    sql`insert into "Project" ("id","workspaceId","name","updatedAt") values
      (${project},${workspace},'Import fixtures',now()),(${otherProject},${otherWorkspace},'Outside import workspace',now())`,
    sql`insert into "Collection" ("id","projectId","name","updatedAt") values (${randomUUID()},${project},'Imported examples',now())`,
  ]);
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const page = await open(people[0]);
  const viewer = await open(people[1], 410, "dark");
  await page.goto(scope("openapi"));
  await button(page, "Postman").click();
  const previewResponse = page.waitForResponse((response) => response.url().endsWith("/api/workspace/import-postman"));
  await page.getByLabel("Postman export file").setInputFiles({ name: "collection.json", mimeType: "application/json", buffer: Buffer.from(collection) });
  const previewReply = await reply(await previewResponse, 200);
  assert.equal(previewReply.document.nodes.length, 2);
  await page.getByRole("checkbox", { name: "Select Deselected folder", exact: true }).uncheck();
  await page.getByText("Blocked protocol", { exact: true }).click();
  await page.getByText("Only HTTP and HTTPS request URLs are supported.", { exact: true }).waitFor();
  await page.getByText("Imported products", { exact: true }).click();
  await page.getByText("Scripts and event handlers are omitted.", { exact: true }).waitFor();
  assert.ok(!(await page.locator("body").innerText()).includes(secret));
  await button(page, "Import 1 request").click();
  await button(page, "Confirm import").click();
  await page.getByText(/Imported 1 request and 3 folders into Imported examples \(2\)/).waitFor();
  const [saved] = await sql`select r."id",r."url",r."config",c."id" as folder,c."parentCollectionId" as container
    from "SavedRequest" r join "Collection" c on r."collectionId"=c.id where r."projectId"=${project} and r."name"='Imported products'`;
  assert.equal(saved.config.auth.value, "{{apiToken}}");
  assert.equal(saved.config.advanced.path[0].value, "42");
  assert.equal(saved.config.queries.length, 3);
  assert.equal(saved.config.queries[2].enabled, false);
  assert.ok(!JSON.stringify(saved).includes(secret));
  const [omitted] = await sql`select count(*)::int as count from "Collection" where "projectId"=${project} and "name"='Deselected folder'`;
  assert.equal(omitted.count, 0);

  await page.getByLabel("Paste Postman JSON").fill(environment);
  await button(page, "Analyze JSON").click();
  await page.getByText("Masked", { exact: true }).waitFor();
  assert.ok(!(await page.locator("body").innerText()).includes(secret));
  await page.getByRole("checkbox", { name: "Store selected secret values encrypted" }).check();
  await button(page, "Import 3 variables").click();
  await button(page, "Confirm import").click();
  await page.getByText(/Imported 3 variables into Imported environment/).waitFor();
  const [env] = await sql`select id,variables from "Environment" where "projectId"=${project} and "name"='Imported environment'`;
  assert.equal(env.variables.entries[0].type, "secret");
  assert.ok(env.variables.entries[0].encrypted?.data && !JSON.stringify(env).includes(secret));
  const [selection] = await sql`select count(*)::int as count from "EnvironmentSelection" where "projectId"=${project}`;
  assert.equal(selection.count, 0);

  const importId = randomUUID();
  const request = { source: collection, action: "import", mode: "collection", projectId: project, container: true, selected: ["0.2"], importId };
  assert.equal((await api(viewer, "import-postman", request)).status(), 403);
  assert.equal((await api(page, "import-postman", { ...request, projectId: otherProject })).status(), 404);
  assert.equal((await api(page, "import-postman", { ...request, selected: ["0.1"] })).status(), 400);
  await reply(await api(page, "import-postman", request), 200);
  assert.deepEqual(await reply(await api(page, "import-postman", request), 200), { alreadyApplied: true });
  const postmanPreview = await reply(await api(page, "import-postman", { source: environment, action: "preview", projectId: project, environmentId: env.id }), 200);
  assert.ok(!JSON.stringify(postmanPreview).includes(secret));
  const merge = await reply(await api(page, "import-postman", { source: environment, action: "import", mode: "variables", projectId: project,
    selected: ["0"], environmentId: env.id, revision: postmanPreview.destination.revision, replace: false, storeSecrets: false, importId: randomUUID() }), 200);
  assert.equal(merge.skipped, 1);
  const [after] = await sql`select variables from "Environment" where id=${env.id} and "projectId"=${project}`;
  assert.deepEqual(after.variables.entries[0].encrypted, env.variables.entries[0].encrypted);

  // A combined count beyond the environment limit must leave the destination and revision untouched.
  const tooMany = JSON.stringify({ name: "Overflow", _postman_variable_scope: "environment",
    values: Array.from({ length: 50 }, (_, index) => ({ key: "field" + index, value: "value" })) });
  assert.equal((await api(page, "import-postman", { source: tooMany, action: "import", mode: "variables", projectId: project,
    selected: Array.from({ length: 50 }, (_, index) => String(index)), environmentId: env.id, revision: postmanPreview.destination.revision,
    replace: false, storeSecrets: false, importId: randomUUID() })).status(), 400);
  const [unchanged] = await sql`select variables from "Environment" where id=${env.id} and "projectId"=${project}`;
  assert.deepEqual(unchanged.variables, after.variables);
  const replacement = JSON.stringify({ name: "Replacement", _postman_variable_scope: "environment",
    values: [{ key: "normal", value: "changed" }] });
  assert.equal((await reply(await api(page, "import-postman", { source: replacement, action: "import", mode: "variables", projectId: project,
    selected: ["0"], environmentId: env.id, revision: postmanPreview.destination.revision, replace: true, storeSecrets: false,
    importId: randomUUID() }), 200)).imported, 1);
  const [updated] = await sql`select variables from "Environment" where id=${env.id} and "projectId"=${project}`;
  assert.equal(updated.variables.entries[1].value, "changed");
  await viewer.goto(scope("openapi"));
  await button(viewer, "Postman").click();
  const drop = await viewer.evaluateHandle((source) => {
    const data = new DataTransfer();
    data.items.add(new File([source], "environment.json", { type: "application/json" }));
    return data;
  }, environment);
  await viewer.locator(".dp-postman-source").dispatchEvent("drop", { dataTransfer: drop });
  await viewer.getByText("Masked", { exact: true }).waitFor();
  assert.equal(await button(viewer, "Import 3 variables").getAttribute("aria-disabled"), "true");
  await noOverflow(viewer);
  await button(viewer, "Clear source").click();
  assert.equal(await viewer.getByLabel("Paste Postman JSON").inputValue(), "");
  console.log("PASS nested file and pasted environment imports, selection, naming, encryption, scope, skipped conflicts and retries");

  await button(page, "OpenAPI").click();
  await button(page, "Load example").click();
  await button(page, "Validate and detect").click();
  await page.getByRole("checkbox", { name: "Select GET /api/products", exact: true }).waitFor();
  await button(page, "Review import (1)").click();
  await button(page.getByRole("dialog"), "Import requests").click();
  await page.getByText("Saved 1 request.", { exact: true }).waitFor();
  console.log("PASS OpenAPI preview and bulk save through the same Import view");

  await page.goto(scope("request"));
  for (const id of [saved.container, saved.folder]) {
    const row = page.locator("#dp-resource-" + id);
    await row.waitFor();
    if (await row.getAttribute("aria-expanded") === "false") await row.click();
  }
  await page.locator("#dp-resource-" + saved.id).click();
  await page.getByRole("tab", { name: /^Params/ }).click();
  assert.equal(await page.getByLabel("Parameter 1 value", { exact: true }).inputValue(), "1");
  await page.getByRole("tablist", { name: "Request configuration" }).getByRole("tab", { name: /^Body/ }).click();
  const editor = page.getByLabel("JSON request body", { exact: true });
  await editor.locator(".cm-line").filter({ hasText: "password" }).click();
  assert.equal(await editor.locator(".cm-activeLine.cm-indent-markers").evaluate((line) => getComputedStyle(line, "::before").zIndex), "0");
  assert.notEqual(await editor.locator(".cm-activeLine.cm-indent-markers").evaluate((line) => getComputedStyle(line, "::before").backgroundImage), "none");
  console.log("PASS imported request reopened through Explorer; parameters and focused indentation guide are visible");

  const firstRun = randomUUID();
  const secondRun = randomUUID();
  await sql.transaction([
    sql`insert into "TestRun" ("id","projectId","requestId","name","kind","status","durationMs","responseDurationMs","httpStatus","startedAt") values
      (${firstRun},${project},${saved.id},'First fixture','REQUEST','PASS',100,10,200,'2026-11-01T04:30:00Z'),
      (${secondRun},${project},${saved.id},'Second fixture','REQUEST','FAIL',900,110,500,'2026-11-02T04:30:00Z')`,
    sql`insert into "TestRun" ("id","projectId","name","kind","status","durationMs","startedAt") values
      (${randomUUID()},${project},'Third fixture','SUITE','CANCELLED',8130,'2026-11-02T05:30:00Z')`,
    ...Array.from({ length: 30 }, (_, index) => sql`insert into "TestRun" ("id","projectId","name","kind","status","durationMs","startedAt") values
      (${randomUUID()},${project},${"Pagination fixture " + index},'WORKFLOW','SKIPPED',6,'2026-10-30T14:00:00Z')`),
  ]);
  const accounts = await reply(await api(page, "analytics?" + new URLSearchParams({ project, timezone: "America/New_York",
    from: "2026-10-30T04:00:00.000Z", to: "2026-11-03T05:00:00.000Z" })), 200);
  assert.equal(accounts.successRate, 0.5);
  assert.deepEqual(accounts.activity.map(({ label, count, duration, median, p95 }) => [label, count, duration, median, p95]), [
    ["2026-10-30", 30, null, null, null], ["2026-10-31", 0, null, null, null], ["2026-11-01", 2, 60, 60, 105], ["2026-11-02", 1, null, null, null],
  ]);
  const visual = await open(people[0]);
  for (const [width, scheme] of [[1420, "light"], [1420, "dark"], [410, "light"], [410, "dark"]]) {
    await visual.setViewportSize({ width, height: 960 });
    await visual.emulateMedia({ colorScheme: scheme });
    await visit(visual, scope("analytics"));
    await dateRange(visual, "2026-10-30", "2026-11-02");
    await visual.getByRole("region", { name: "Response-time trends" }).waitFor();
    await visual.locator(".recharts-line-dot").first().waitFor();
    await visual.locator(".recharts-bar-rectangle path:visible").first().waitFor();
    await visual.locator(".recharts-pie-sector path:visible").first().waitFor();
    await noOverflow(visual);
    await visual.screenshot({ path: join(screenshots, "analytics-" + width + "-" + scheme + ".png") });
    await button(visual, "Average").click();
    assert.equal(await button(visual, "Average").getAttribute("aria-pressed"), "false");
    await button(visual, "Show all").click();
    const outcomes = visual.getByRole("region", { name: "Execution outcomes", exact: true });
    await button(outcomes, "Skipped").click();
    assert.equal(await button(outcomes, "Skipped").getAttribute("aria-pressed"), "false");
    await button(outcomes, "Show all slices").click();
    const activity = visual.getByRole("region", { name: "Execution activity" });
    const passedBar = activity.locator(".recharts-bar-rectangle path").first();
    await passedBar.hover();
    await activity.locator(".recharts-default-tooltip").waitFor();
    await passedBar.click();
    await visual.getByRole("heading", { name: "Execution History" }).waitFor();
    await button(visual, "Remove filter: Passed").waitFor();
    await button(visual, "Remove filter: From 2026-11-01").waitFor();
    await button(visual, "First fixture").waitFor();
    await button(visual, "Actions for First fixture").click();
    await visual.getByRole("menuitem", { name: "Inspect execution" }).press("Escape");
    assert.equal(await button(visual, "Actions for First fixture").getAttribute("aria-expanded"), "false");
    await button(visual, "First fixture").click({ button: "right" });
    await visual.getByRole("menuitem", { name: "Inspect execution" }).click();
    await visual.getByRole("region", { name: "Execution details" }).getByText("HTTP status", { exact: true }).waitFor();
    if (width > 850) {
      const divider = visual.getByRole("separator", { name: "Resize History panels" });
      await divider.focus(); await divider.press("ArrowRight");
      assert.equal(await divider.getAttribute("aria-valuenow"), "512");
      const box = await divider.boundingBox();
      await visual.mouse.move(box.x + box.width / 2, box.y + 12);
      await visual.mouse.down();
      await visual.mouse.move(box.x + 25, box.y + 12);
      await visual.mouse.up();
      assert.ok(Number(await divider.getAttribute("aria-valuenow")) > 512);
    }
    await noOverflow(visual);
    await button(visual, "Analytics").click();
    await visual.getByText("2026-10-30 through 2026-11-02", { exact: true }).waitFor();
    await button(visual, "Open failed executions in History").click();
    await button(visual, "Remove filter: Failed").waitFor();
    await button(visual, "Remove filter: Through 2026-11-02").waitFor();
    if (width === 1420 && scheme === "light") {
      await button(visual, "Analytics").click();
      const region = visual.getByRole("region", { name: "Execution outcomes" });
      await region.scrollIntoViewIfNeeded();
      const visiblePoint = await visual.waitForFunction(() => {
        const path = document.querySelector(".dp-donut .recharts-pie-sector path");
        if (!path) return null;
        const box = path.getBoundingClientRect();
        for (let x = box.left + 1; x < box.right; x += 2) {
          for (let y = box.top + 1; y < box.bottom; y += 2) {
            if (document.elementFromPoint(x, y) === path) return { x, y };
          }
        }
        return null;
      });
      const point = await visiblePoint.jsonValue();
      assert.ok(point, "Expected a visible point inside the donut segment");
      await visual.mouse.move(point.x, point.y);
      await visual.getByRole("region", { name: "Execution outcomes" }).locator(".recharts-default-tooltip").waitFor();
      await visual.mouse.click(point.x, point.y);
      await button(visual, "Remove filter: Passed").waitFor();
    }
    console.log("PASS charts and History drilldown at " + width + " px in " + scheme);
  }
  await visual.context().close();
  console.log("PASS persisted daily sample statistics, zero/null days, chart legends and tooltips, accurate History drilldown and keyboard resize in both themes and widths");

  await page.goto(scope("history"));
  const list = page.getByRole("region", { name: "Execution list" });
  await list.getByText("1–30", { exact: true }).waitFor();
  await list.getByRole("checkbox", { name: "Select Third fixture", exact: true }).check();
  await button(list, "Next page").click();
  await list.getByText("31–33", { exact: true }).waitFor();
  assert.equal(await button(list, "Delete selected").count(), 1);
  await button(list, "Previous page").click();
  await list.getByRole("checkbox", { name: "Select Third fixture", exact: true }).waitFor();
  assert.ok(await list.getByRole("checkbox", { name: "Select Third fixture", exact: true }).isChecked());
  await button(list, "Delete selected").click();
  await button(page.getByRole("dialog"), "Delete history").click();
  await page.getByText("Removed 1 execution.", { exact: true }).waitFor();
  await page.getByRole("button", { name: /^Advanced/ }).click();
  await page.getByRole("dialog").getByLabel("Sort").selectOption("slowest");
  await button(page.getByRole("dialog"), "Apply filters").click();
  await button(page, "Remove filter: Sort: slowest").waitFor();
  await button(page, "Analytics").click();
  await dateRange(page, "2001-01-01", "2001-01-02");
  await page.getByText("No executions in this range", { exact: true }).waitFor();
  console.log("PASS History filters, pagination, across-page selection, confirmed deletion and empty Analytics range");
} finally {
  try { await browser?.close(); }
  finally {
    await sql.transaction([
      sql`delete from "Workspace" where id in (${workspace},${otherWorkspace}) and name=${label}`,
      ...people.map(({ id, email }) => sql`delete from "User" where id=${id} and email=${email}`),
    ]);
    const [remaining] = await sql`select (select count(*) from "Workspace" where id in (${workspace},${otherWorkspace}))
      + (select count(*) from "User" where id in (${people[0].id},${people[1].id})) as count`;
    assert.equal(Number(remaining.count), 0);
    console.log("PASS disposable workspace and account cleanup");
  }
}
