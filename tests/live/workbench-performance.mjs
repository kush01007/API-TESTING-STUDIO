/** Purpose: Measures production Workbench interactions with disposable authentication and local browser fixtures. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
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
const origin = "http://127.0.0.1:32256";
const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
const runs = [], visits = [], edits = [], switches = [], searches = [];
const interactionsOnly = process.env.STUDIO_INTERACTIONS_ONLY === "true";
const securityOnly = process.env.STUDIO_SECURITY_ONLY === "true";
const sessionOnly = process.env.STUDIO_SESSION_ONLY === "true";
const viewer = randomUUID(), viewerToken = randomBytes(32).toString("base64url");
const device = randomUUID();
const date = "2026-01-01T00:00:00.000Z";
const rows = Array.from({ length: 1200 }, (_, i) => ({ id: randomUUID(), method: "GET", name: "Fixture " + String(i).padStart(4, "0") }));
const projects = [{ id: project, name: "Team project", description: "", collections: [], requests: rows },
  { id: otherProject, name: "Other project", description: "", collections: [], requests: rows.slice(0, 2).map((x) => ({ ...x, id: randomUUID() })) }];
const config = { headers: [], queries: [], auth: { type: "none" }, needsSecrets: false };
const saved = (id) => ({ id, name: rows.find((r) => r.id === id)?.name ?? "Other", method: "GET", url: "http://127.0.0.1:4000/fixture",
  revision: date, config, timeoutMs: 10000, collectionId: null });
const snapshot = (values) => {
  const arr = values.slice().sort((a,b) => a-b);
  const at = (p) => Math.round(arr[Math.ceil(arr.length * p)-1] * 10) / 10;
  return { n: arr.length, p50: at(.5), p95: at(.95) };
};
let browser, seeded = false;
try {
  await sql.transaction([
    sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${actor},${`assistant-${actor}@example.test`},'Assistant fixture','fixture-only',now(),now())`,
    sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${actor},${createHash("sha256").update(token).digest("hex")},now()+interval '1 hour')`,
    sql`INSERT INTO "Workspace" (id,name,type,"updatedAt") VALUES (${workspace},'First team','TEAM',now())`,
    sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${actor},'OWNER')`,
    sql`INSERT INTO "Project" (id,"workspaceId",name,"updatedAt") VALUES (${project},${workspace},'Team project',now()),(${otherProject},${workspace},'Different project',now())`,


    ...(securityOnly ? [
      sql`INSERT INTO "User" (id,email,name,"passwordHash","emailVerifiedAt","updatedAt") VALUES (${viewer},${"viewer-"+viewer+"@example.test"},'Viewer fixture','fixture-only',now(),now())`,
      sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${randomUUID()},${viewer},${createHash("sha256").update(viewerToken).digest("hex")},now()+interval '1 hour')`,
      sql`INSERT INTO "WorkspaceMember" ("workspaceId","userId",role) VALUES (${workspace},${viewer},'VIEWER')`,
    ] : []),
  ]);

  seeded = true;
  browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1360, height: 820 }, colorScheme: "light" });
  await context.addCookies([{ domain: "127.0.0.1", path: "/", name: "__Host-studio-session", value: token, httpOnly: true, secure: true }]);
  await context.addInitScript(({ key, ids }) => {
    if (ids.length && !localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ ids, activeId: ids[0] }));
    window.lag = [];
    new PerformanceObserver((list) => window.lag.push(...list.getEntries().map((e) => e.duration))).observe({ type: "longtask", buffered: true });
  }, { key: `studio.workbench:${actor}:${workspace}:${project}.openTabs`, ids: securityOnly || sessionOnly ? [] : rows.slice(0, 8).map((r) => r.id) });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const traffic = [];
  const button = (name) => page.getByRole("button", { name, exact: true });
  let pending, executionId, coverageCalls = 0;
  const devices = interactionsOnly ? [{ id: device, name: "Fixture agent", status: "Connected", platform: "win32",
    version: "0.2.0", permissions: { headless: false, types: ["request"], origins: ["http://127.0.0.1:4000"] } }] : [];
  await page.route("**/api/**", async (route) => {
    if (securityOnly || sessionOnly) return route.continue();
    const url = new URL(route.request().url()), path = url.pathname.split("/").pop();
    const q = url.searchParams;
    traffic.push(path);
    if (path === "request") {
      const headers = route.request().headers();
      assert.equal(headers["x-studio-device"], device);
      executionId = headers["x-studio-execution"];
      const json = await new Promise((resolve) => { pending = resolve; });
      pending = undefined;
      return route.fulfill({ json });
    }
    if (path === "cancel") {
      assert.equal(route.request().postDataJSON().id, executionId);
      pending({ kind: "cancelled", message: "Execution cancelled.", durationMs: 0 });
      return route.fulfill({ json: { accepted: true } });
    }
    if (path === "coverage") {
      coverageCalls++;
      if (coverageCalls === 2) await new Promise((resolve) => { pending = resolve; });
      if (coverageCalls === 3) return route.fulfill({ status: 403, json: { message: "Access denied." } });
      return route.fulfill({ json: { endpoints: [], groups: [], coverage: [], environments: [], groupLimit: 500 } });
    }
    const payload = {
      projects: { projects, role: "OWNER" }, teams: { workspaces: [{ name: "First team", type: "TEAM", role: "OWNER", id: workspace }] },
      requests: { requests: q.getAll("requestId").map(saved) }, agents: { devices, pending: [], available: true },
      environments: { activeId: null, environments: [] }, notifications: { unread: 0 }, ci: { jobs: [] },
      history: { items: rows.slice(0, 25).map((r) => ({ ...r, projectId: project, project: "Team project", kind: "REQUEST",
        status: "PASS", startedAt: date, durationMs: 10, httpStatus: 200, source: "WEB" })), page: 1, hasMore: true, cutoff: date, environments: [] },
      analytics: { total: 10000, passed: 10000, failed: 0, errors: 0, skipped: 0, cancelled: 0, regressions: 0,
        activity: [], httpStatuses: [], slowest: [], failing: [], testCases: 0, assertions: 0, assertionsPassed: 0 },
      contracts: [],
    }[path];
    if (!payload) return route.fulfill({ status: 404, json: { message: "Fixture unavailable." } });
    await route.fulfill({ json: payload });
  });
  const address = origin + "/?" + new URLSearchParams({ workspace, project, view: "request" });
  const input = page.locator("#dp-request-url");
  const search = page.locator('input[aria-label="Find requests"]');
  const frame = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))));
  const ready = async () => {
    await input.waitFor();
    await page.locator(".dp-tree-request").first().waitFor();
    await frame();
    return page.evaluate(() => {
      const js = performance.getEntriesByType("resource").filter((item) => item.name.endsWith(".js"));
      return { ttfb: Math.round(performance.getEntriesByType("navigation")[0].responseStart),
        ready: Math.round(performance.now()), bytes: js.reduce((sum,item) => sum+item.decodedBodySize,0),
        js: js.length, nodes: document.querySelectorAll(".dp-tree-row").length, tasks: window.lag.length,
        taskMs: Math.round(window.lag.reduce((a,b) => a+b,0)) };
    });
  };
  async function interactions() {
    await page.goto(address, { waitUntil: "domcontentloaded" });
    await ready();
    await page.getByRole("button", { name: /^Execution target:/ }).click();
    await page.getByRole("menuitemradio", { name: /Fixture agent/ }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /Execution target: Local · Fixture agent/ }).waitFor();
    const firstSend = page.waitForRequest("**/api/playground/request");
    await button("Send").click();
    await firstSend;
    await button("Sending…").waitFor();
    await button("Cancel").click();
    await page.getByText("Execution cancelled.", { exact: true }).first().waitFor();
    console.log("Restored target, sending state and cancellation verified.");
    const secondSend = page.waitForRequest("**/api/playground/request");
    await button("Send").click();
    await secondSend;
    await button("Sending…").waitFor();
    await input.fill(saved(rows[0].id).url + "?updated=1");
    pending({ kind: "response", headers: [["content-type", "application/json"]], statusCode: 200,
      body: { ok: true }, bodyFormat: "json", durationMs: 10 });
    await page.getByText("HTTP 200", { exact: true }).first().waitFor();
    await page.getByText(/This response may be outdated/).waitFor();
    console.log("Edited request retains outdated result.");
    await button("Analytics").click();
    await page.getByRole("tab", { name: "Coverage", exact: true }).click();
    const empty = page.getByText("No known endpoints", { exact: true });
    await empty.waitFor();
    const refreshed = page.waitForRequest("**/api/workspace/coverage?*");
    await button("Refresh analytics").click();
    await refreshed;
    await page.getByText(/Refreshing coverage/).waitFor();
    assert.ok(await empty.isVisible());
    pending();
    await page.getByText(/Refreshing coverage/).waitFor({ state: "hidden" });
    await button("Refresh analytics").click();
    await page.getByText("Access denied.", { exact: true }).waitFor();
    assert.equal(await empty.count(), 0);
    console.log("Coverage refresh and access rejection verified.");
  }
  async function benchmark() {
    for (let i=0; i<3; i++) {
      traffic.length = 0;
      await page.emulateMedia({ colorScheme: i === 1 ? "dark" : "light" });
      await page.goto(address, { waitUntil: "domcontentloaded" });
      const result = await ready();
      runs.push({ ...result, api: traffic.slice() });
      visits.push(result.ready);
      if (await input.inputValue() !== saved(rows[0].id).url) throw new Error("Active request lost");
    }
    console.log("Loads", JSON.stringify(runs));
    if (process.env.STUDIO_STARTUP_ONLY === "true") {
      console.log("Startup", JSON.stringify({ visits: snapshot(visits), ttfb: snapshot(runs.map((run) => run.ttfb)) }));
      return;
    }
    for (let i=0; i<10; i++) {
      const start = performance.now();
      await input.fill(saved(rows[0].id).url + "?q=" + i);
      await frame();
      edits.push(performance.now()-start);
    }
    for (let i=0; i<6; i++) {
      const start = performance.now();
      await search.fill(i % 2 ? "" : "Fixture 000");
      await frame();
      searches.push(performance.now()-start);
    }
    const tree = page.locator(".dp-tree");
    await tree.evaluate((el) => el.scrollTop = el.scrollHeight);
    await frame();
    if (!(await tree.evaluate((el) => el.scrollTop > 0))) throw new Error("Explorer scroll failed");
    await tree.evaluate((el) => el.scrollTop = 0);
    await page.locator(".dp-tree-request button[aria-haspopup=menu]").first().click();
    await page.keyboard.press("Escape");
    const divider = page.getByRole("separator", { name: "Resize explorer" });
    const width = await divider.getAttribute("aria-valuenow");
    await divider.press("ArrowRight");
    if (width === await divider.getAttribute("aria-valuenow")) throw new Error("Resize failed");
    await divider.press("ArrowLeft");
    await page.locator(".dp-tree-project .dp-tree-resource").press("End");
    await page.locator("#dp-resource-" + rows.at(-1).id).waitFor();
    await page.keyboard.press("Home");
    await frame();
    await button("New request").click();
    await input.waitFor();
    await input.fill("http://127.0.0.1:4000/temporary");
    const projectSelect = page.getByRole("button", { name: /^Project:/ });
    for (let i=0;i<4;i++) {
      await projectSelect.click();
      const menu = page.getByRole("menuitemradio", { name: i % 2 ? "Team project" : "Other project", exact: true });
      const start = performance.now();
      await menu.click();
      await page.locator(".dp-tree").getByText(i % 2 ? "Fixture 0000" : "Other project", { exact: true }).first().waitFor();
      await frame();
      switches.push(performance.now()-start);
    }
    console.log("Interaction", JSON.stringify({ edits: snapshot(edits), searches: snapshot(searches), switches: snapshot(switches) }));
    await button("History").click();
    await page.locator(".dp-history-table tbody tr").first().waitFor();
    await button("Analytics").click();
    await page.locator('select[aria-label="Analytics execution source"]').waitFor();
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 800 });
    await frame();
    console.log("Samples", JSON.stringify({ visits: snapshot(visits), edits: snapshot(edits), searches: snapshot(searches),
      switches: snapshot(switches), overflow: await page.evaluate(() => document.documentElement.scrollWidth-innerWidth) }));
  }
  async function securityChecks() {
    const response = await page.goto(address, { waitUntil: "domcontentloaded" });
    const headers = response.headers();
    assert.match(headers["content-security-policy"], /frame-ancestors 'none'/);
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.equal(headers["x-frame-options"], "DENY");
    assert.equal(headers["referrer-policy"], "no-referrer");
    assert.equal(headers["x-powered-by"], undefined);
    for (const path of ["/legacy", "/design-preview"]) assert.equal((await fetch(origin + path)).status, 404);
    console.log("Production headers and development route isolation verified.");
    const readCache = () => page.evaluate(() => new Promise((resolve, reject) => {
      const db = indexedDB.open("studio-workbench-recovery");
      db.onerror = () => reject(db.error);
      db.onsuccess = () => {
        if (!db.result.objectStoreNames.contains("drafts")) { db.result.close(); resolve([]); return; }
        const read = db.result.transaction("drafts").objectStore("drafts").getAll();
        read.onsuccess = () => { db.result.close(); resolve(read.result); };
      };
    }));
    await page.locator(".dp-new-tab").click().catch(async (error) => {
      console.log("Workbench state", await page.evaluate(() => ({
        path: location.pathname, shell: !!document.querySelector(".dp-shell"),
        loading: document.body.innerText.includes("Loading projects"),
        unavailable: document.body.innerText.includes("unavailable"),
        error: document.body.innerText.includes("Could not"),
      })));
      throw error;
    });
    const safe = "http://localhost:3000/api/users";
    await input.fill(safe);
    await page.waitForFunction(() => sessionStorage.getItem("studio.workbench:recoveryTab"));
    await frame();
    assert.equal((await readCache())[0].snapshot.items[0].url, safe);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("Recovered", { exact: true }).waitFor();
    assert.equal(await input.inputValue(), safe);
    await input.fill(safe + "?token=fixture-only");
    await frame();
    assert.equal((await readCache()).length, 0);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("fixture-only") || JSON.stringify(sessionStorage).includes("fixture-only")), false);
    await input.fill(safe);
    await frame();
    console.log("Recovery, sensitive edit removal and browser storage checks passed.");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(origin + "/?" + new URLSearchParams({ workspace, view: "account" }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.innerText.includes("Loading projects"));
    await frame();
    await button("Sessions").press("Enter");
    await page.getByRole("region", { name: "Active sessions" }).waitFor().catch(async (error) => {
      console.log("Sessions state", await page.evaluate(() => ({
        active: document.querySelector(".dp-settings-nav [aria-current]")?.textContent,
        loaded: !!document.querySelector('[aria-label="Active sessions"]'),
        error: !!document.querySelector('[role="alert"]'),
        activePanel: !!document.querySelector("#settings-sessions:not([hidden])"),
      })));
      throw error;
    });
    await button("Security").click();
    await page.locator("#settings-security").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log("Narrow dark account settings and keyboard navigation passed.");
    await context.addCookies([{ domain: "127.0.0.1", path: "/", name: "__Host-studio-session", value: viewerToken, httpOnly: true, secure: true }]);
    const stale = await page.evaluate(async () => (await fetch("/api/workspace/projects", { headers: {
      "x-studio-account": document.querySelector("[data-studio-account]").dataset.studioAccount,
      "x-studio-workspace": new URL(location.href).searchParams.get("workspace"),
    } })).status);
    assert.equal(stale, 401);
    await page.goto(address, { waitUntil: "domcontentloaded" });
    await page.getByText("Read-only", { exact: true }).waitFor();
    await frame();
    assert.equal(await page.getByText("Recovered", { exact: true }).count(), 0);
    assert.equal((await readCache()).length, 0);
    await sql`DELETE FROM "WorkspaceMember" WHERE "workspaceId"=${workspace}::uuid AND "userId"=${viewer}::uuid`;
    const denied = await fetch(origin + "/api/workspace/projects", { headers: {
      cookie: "__Host-studio-session=" + viewerToken, "x-studio-workspace": workspace,
    } });
    assert.equal(denied.status, 404);
    console.log("Account switching, stale account rejection, viewer isolation and membership revocation passed.");
  }
  async function sessionChecks() {
    const key = `studio.workbench:${actor}:${workspace}:${project}.layout.executionTarget`;
    await context.addInitScript((key) => {
      localStorage.setItem(key, "{invalid");
    }, key);
    await page.goto(address, { waitUntil: "domcontentloaded" });
    await page.locator(".dp-new-tab").click();
    await page.getByRole("button", { name: "Execution target: Choose" }).waitFor();
    assert.equal(await page.locator("#dp-send").getAttribute("aria-disabled"), "true");
    await input.fill("http://localhost:3000/api/status");
    await page.waitForFunction(() => sessionStorage.getItem("studio.workbench:recoveryTab"));
    await frame();
    console.log("Malformed target preference kept execution disabled.");
    const otherSession = randomUUID();
    await sql`INSERT INTO "Session" (id,"userId","tokenHash","expiresAt") VALUES (${otherSession},${actor},${createHash("sha256").update(randomBytes(32)).digest("hex")},now()+interval '1 hour')`;
    const headers = { origin: "https://studio.example.test", cookie: "__Host-studio-session=" + token,
      "x-studio-request": "1", "Content-Type": "application/json", "x-studio-account": actor };
    const revoke = await fetch(origin + "/api/auth/sessions", { method: "DELETE", headers, body: JSON.stringify({ id: otherSession }) });
    assert.equal(revoke.status, 200);
    assert.equal((await sql`SELECT count(*)::int AS count FROM "Session" WHERE id=${otherSession}::uuid`)[0].count, 0);
    console.log("Second session revoked through the account route.");
    // Local Next listens on loopback HTTP. Supply the configured HTTPS origin only for this fixture.
    await page.route("**/api/auth/logout", async (route) => {
      const response = await fetch(origin + "/api/auth/logout", { method: "POST", headers, body: "{}" });
      assert.equal(response.status, 204);
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers) });
    });
    await page.goto(origin + "/?" + new URLSearchParams({ workspace, view: "account" }), { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.innerText.includes("Loading projects"));
    await frame();
    await button("Sessions").press("Enter");
    await page.getByRole("region", { name: "Active sessions" }).waitFor();
    const signOut = page.locator("#settings-sessions").getByRole("button", { name: "Sign out", exact: true });
    page.on("dialog", (dialog) => dialog.accept());
    await signOut.press("Enter");
    await page.waitForURL("**/login**");
    assert.equal((await fetch(origin + "/api/auth/session", { headers })).status, 401);
    assert.equal(await page.evaluate(async () => (await indexedDB.databases()).some((item) => item.name === "studio-workbench-recovery")), false);
    assert.equal(await page.evaluate(() => Object.keys(sessionStorage).some((name) => name.startsWith("studio.workbench:"))), false);
    console.log("Logout revoked the session and removed browser draft storage.");
  }
  if (sessionOnly) await sessionChecks();
  else if (securityOnly) await securityChecks();
  else if (interactionsOnly) await interactions();
  else await benchmark();
} catch (error) {
  console.error(error.message.split("\n")[0].slice(0,130), error.stack?.split("\n").find((line) => line.includes("workbench-performance.mjs:")));
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (seeded) {
    await sql.transaction([sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`, sql`DELETE FROM "User" WHERE id=${actor}::uuid`,
      ...(securityOnly ? [sql`DELETE FROM "User" WHERE id=${viewer}::uuid`] : [])]);
    console.log("Removed disposable fixture.");
  }
}
