/** Purpose: Verifies advanced transport over loopback and Workbench journeys with disposable Neon records. */

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";
import express from "express";
import fixtureModule from "../../sandbox/routes/clientFixture.ts";
import executorModule from "../../src/engine/executor/requestExecutor.ts";
import assetModule from "../../src/features/playground/sandbox-assets.ts";
import redactionModule from "../../src/features/playground/playground-output-redaction.ts";

const { clientFixture, readFixtureBody } = fixtureModule;
const { executeRequest } = executorModule;
const { approvedSandboxRaster } = assetModule;
const { playgroundRedactor } = redactionModule;

const app = express();
app.all("/api/client-fixture/:value", readFixtureBody, clientFixture);
const fixture = app.listen(0, "127.0.0.1");
await once(fixture, "listening");
const fixtureUrl = `http://127.0.0.1:${fixture.address().port}/api/client-fixture/a%2Fb`;
const target = "http://127.0.0.1:4000/api/register";
const origin = "http://127.0.0.1:3000";
const file = { name: "sample.dat", mediaType: "application/octet-stream", base64: "YWJj" };
const formats = [
  ["None", {}, null], ["JSON", { body: { example: 1 } }, "application/json"],
  ["Raw text", { payload: { kind: "text", text: "Hello" } }, "text/plain"],
  ["XML", { payload: { kind: "xml", text: "<example/>" } }, "application/xml"],
  ["HTML", { payload: { kind: "html", text: "<p>Example</p>" } }, "text/html"],
  ["x-www-form-urlencoded", { payload: { kind: "form", fields: [{ key: "field", value: "two words" }] } }, "application/x-www-form-urlencoded"],
  ["Multipart form-data", { payload: { kind: "multipart", parts: [{ key: "caption", value: "example" }, { key: "file", file }] } }, "multipart/form-data"],
  ["Binary file", { payload: { kind: "binary", file } }, "application/octet-stream"],
];
const run = (view, extra = {}) => executeRequest({ method: "GET", url: `${fixtureUrl}?view=${view}`, ...extra }, undefined, { raster: approvedSandboxRaster });
const info = (result) => {
  assert.equal(result.kind, "response");
  return result;
};
let browser;
try {
  for (const [label, config, media] of formats) {
    let boundary;
    const request = { method: "POST", url: fixtureUrl, ...config, cookies: [{ key: "sample", value: "fixture-cookie" }] };
    const result = info(await executeRequest(request, undefined, { outgoing: (outgoing) => { boundary = outgoing.headers.get("content-type"); } }));
    assert.equal(result.statusCode, 200);
    assert.equal(result.requestBytes === 0, label === "None");
    if (label === "Multipart form-data" || label === "Binary file") {
      assert.equal(result.capture.withheld, true);
      assert.equal(result.body, "");
      assert.equal(result.headers.length, 0);
      assert.ok(label === "Multipart form-data" ? boundary.startsWith("multipart/form-data; boundary=") : result.requestBytes === 3);
    } else {
      assert.deepEqual(result.body, { path: "a/b", mode: media, bytes: result.requestBytes, cookies: 1, queryKeys: [] });
    }
    console.log(`PASS live loopback ${label}`);
  }
  const html = info(await run("html"));
  const xml = info(await run("xml"));
  const raster = info(await run("png"));
  const binary = info(await run("binary"));
  assert.equal(raster.capture.raster, "sandbox-pixel");
  assert.equal(binary.capture.binary, true);
  assert.equal(binary.capture.bytes, 5);
  assert.equal(binary.body, "");
  assert.equal(info(await run("large")).capture.complete, false);
  assert.equal((await run("delay", { timeoutMs: 35 })).kind, "timeout");
  const cancel = new AbortController();
  const pending = executeRequest({ method: "GET", url: `${fixtureUrl}?view=delay` }, cancel.signal);
  setTimeout(() => cancel.abort(), 35);
  assert.equal((await pending).kind, "cancelled");
  console.log("PASS live captures, raster allowlist, overflow, timeout and cancellation");
  if (process.argv.includes("--transport-only")) process.exitCode = 0;
  else await verifyBrowser({ html, xml, raster, binary });
} finally {
  await browser?.close();
  fixture.closeAllConnections();
  await new Promise((resolve) => fixture.close(resolve));
}

async function verifyBrowser(captures) {
  const direct = new URL(process.env.DIRECT_URL);
  const pooled = new URL(process.env.DATABASE_URL);
  const designated = "ep-fancy-fog-biaazjie.c-5.ap-southeast-1.aws.neon.tech";
  assert.equal(direct.hostname, designated, "Direct URL must use the designated Neon endpoint");
  assert.ok(pooled.hostname.replace("-pooler.", ".") === designated && pooled.pathname === direct.pathname, "Runtime URL must target the same database");
  console.log("PASS designated Neon endpoint matches direct and pooled settings");
  assert.ok((await fetch(origin + "/design-preview")).ok, "Start the local development server");
  const sql = neon(direct.href);
  const [owner, workspace, project, request, session] = Array.from({ length: 5 }, randomUUID);
  const email = `advanced-client-${owner}@example.test`;
  const token = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(token).digest("hex");
  const config = { headers: [], queries: [], bodyText: '{"example":1}', auth: { type: "none" } };
  const output = join(tmpdir(), "api-studio-advanced-client");
  const require = createRequire(import.meta.url);
  const { chromium } = await import(pathToFileURL(require.resolve(process.env.STUDIO_PLAYWRIGHT_MODULE || "playwright")).href);
  await mkdir(output, { recursive: true });
  const failures = [];
  const check = async (label, action) => {
    if (process.env.STUDIO_ADVANCED_FOCUS && !label.startsWith(process.env.STUDIO_ADVANCED_FOCUS)) return;
    try { await action(); console.log(`PASS ${label}`); }
    catch (error) { failures.push(label); console.error(`FAIL ${label}\n${error.message.split("\n").slice(0, 8).join("\n")}`); }
  };
  try {
    await sql.transaction([
      sql`insert into "User" ("id","email","name","passwordHash","emailVerifiedAt","updatedAt") values (${owner},${email},'Disposable advanced client','fixture-no-password-login',now(),now())`,
      sql`insert into "Workspace" ("id","name","type","updatedAt") values (${workspace},'Advanced client fixture','TEAM',now())`,
      sql`insert into "WorkspaceMember" ("workspaceId","userId","role") values (${workspace},${owner},'OWNER')`,
      sql`insert into "Project" ("id","workspaceId","name","updatedAt") values (${project},${workspace},'Transport fixtures',now())`,
      sql`insert into "SavedRequest" ("id","projectId","name","method","url","timeoutMs","config","updatedAt") values
        (${request},${project},'Transport','POST',${target},10000,${JSON.stringify(config)}::jsonb,now())`,
      sql`insert into "Session" ("id","userId","tokenHash","expiresAt") values (${session},${owner},${digest},now()+interval '1 hour')`,
    ]);
    browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
    const url = (view) => `${origin}/?${new URLSearchParams({ workspace, project, view })}`;
    const button = (root, name) => root.getByRole("button", { name, exact: true });
    const tools = (page) => page.getByRole("navigation", { name: "Request tools" });
    const tab = (root, name) => root.getByRole("tab", { name });
    const address = (page) => page.getByRole("textbox", { name: "Request URL" });
    const response = (page) => page.getByRole("region", { name: "Response editor" });
    async function open(width, theme, autoSave = false) {
      const context = await browser.newContext({ viewport: { width, height: width < 800 ? 820 : 900 }, colorScheme: theme });
      await context.addCookies([{ name: "studio-session", value: token, url: origin, httpOnly: true }]);
      await context.addInitScript((enabled) => {
        localStorage.setItem("studio.workbench.layout.autoSave", JSON.stringify({ mode: enabled ? "afterDelay" : "off", delay: 1000 }));
      }, autoSave);
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(url("request"));
      if (width < 800 && await button(page, "Show Explorer").isVisible()) await button(page, "Show Explorer").click();
      await page.locator(`#dp-resource-${request}`).click();
      await address(page).waitFor();
      return page;
    }
    async function select(page, label, value) {
      await page.getByRole("button", { name: new RegExp(`^${label}:`) }).click();
      await page.getByRole("menuitemradio", { name: value, exact: true }).click();
    }
    async function source(page, label, contents) {
      await page.getByRole("textbox", { name: label, exact: true }).focus();
      await page.keyboard.press("Control+a");
      await page.keyboard.insertText(contents);
    }
    async function send(page, status) {
      const completed = page.waitForResponse((reply) => new URL(reply.url()).pathname === "/api/playground/request");
      await button(page, "Send").click();
      const result = await (await completed).json();
      assert.equal(result.statusCode, status, result.message ?? result.kind);
      await response(page).getByText(`HTTP ${status}`, { exact: true }).waitFor();
      return result;
    }
    const page = await open(1366, "light");
    await check("Chromium desktop live Draft, Save, reload, undo and inspector", async () => {
      await tab(page.getByRole("region", { name: "Request editor" }), /^Body/).click();
      await select(page, "Body format", "Raw text");
      await source(page, "Raw request body", "Raw draft");
      await select(page, "Body format", "XML");
      await source(page, "XML request body", "<sample>XML draft</sample>");
      await select(page, "Body format", "Raw text");
      assert.match(await page.getByRole("textbox", { name: "Raw request body" }).innerText(), /Raw draft/);
      await source(page, "Raw request body", "Raw update");
      await page.keyboard.press("Control+z");
      assert.match(await page.getByRole("textbox", { name: "Raw request body" }).innerText(), /Raw draft/);
      await address(page).fill("http://127.0.0.1:4000/api/{route}");
      await tab(page.getByRole("region", { name: "Request editor" }), /^Path/).click();
      await page.getByRole("textbox", { name: "Path parameter route" }).fill("a/b c");
      await tab(page.getByRole("region", { name: "Request editor" }), /^Cookies/).click();
      await button(page, "Add cookie").click();
      await page.getByLabel("Cookie 1 name").fill("fixture");
      await page.getByLabel("Cookie 1 value").fill("browser-cookie-private");
      await button(page, "Request options").click();
      await page.getByRole("menuitem", { name: "Inspect resolved request" }).click();
      const inspector = page.getByRole("dialog", { name: "Resolved request" });
      await inspector.getByText("/api/a%2Fb%20c", { exact: true }).waitFor();
      assert.ok(!(await inspector.innerText()).includes("browser-cookie-private"));
      await button(inspector, "Done").click();
      await button(page, "Save request, unsaved changes").or(button(page, "Save request")).click();
      await page.waitForFunction(() => document.querySelector(".dp-save-status")?.textContent.includes("Saved"));
      const [row] = await sql`select "config" from "SavedRequest" where "id"=${request} and "projectId"=${project}`;
      assert.equal(row.config.advanced.text.text, "Raw draft");
      assert.equal(row.config.advanced.cookies[0].value, "");
      assert.equal(row.config.advanced.path[0].value, "a/b c");
      await page.reload();
      await address(page).waitFor();
      await tab(page.getByRole("region", { name: "Request editor" }), /^Body/).click();
      await select(page, "Body format", "XML");
      assert.match(await page.getByRole("textbox", { name: "XML request body" }).innerText(), /XML draft/);
      await address(page).fill(target);
      await select(page, "Body format", "None");
      await send(page, 400);
      await tab(response(page), "Details").click();
      await response(page).getByText("Executed configuration", { exact: false }).waitFor();
      await page.screenshot({ path: join(output, "transport-desktop-light.png") });
    });

    await check("Chromium all body inputs, file reselection and Auto Save against the live sandbox", async () => {
      const editor = await open(1366, "dark", true);
      const requestPanel = editor.getByRole("region", { name: "Request editor" });
      await address(editor).fill(target);
      await tab(requestPanel, /^Body/).click();
      for (const [label, config, media] of formats) {
        await select(editor, "Body format", label);
        if (label === "Raw text") await source(editor, "Raw request body", "Transport draft");
        if (label === "XML") await source(editor, "XML request body", config.payload.text);
        if (label === "HTML") await source(editor, "HTML request body", config.payload.text);
        if (label === "x-www-form-urlencoded") {
          await button(editor, "Add form field").click();
          await editor.getByLabel("Form field 1 name").fill("fixture");
          await editor.getByLabel("Form field 1 value").fill("two words");
        }
        if (label === "Multipart form-data") {
          await button(editor, "Add text").click();
          await editor.getByLabel("Part 1 name").fill("caption");
          await editor.getByLabel("Part 1 value").fill("sample");
          await button(editor, "Add file").click();
          await editor.getByLabel("Part 2 name").fill("file");
          await editor.getByLabel("Part 2 file").setInputFiles({ name: file.name, mimeType: file.mediaType, buffer: Buffer.from("abc") });
          await editor.getByText(file.name, { exact: true }).waitFor();
        }
        if (label === "Binary file") {
          await editor.getByLabel("Binary file", { exact: true }).setInputFiles({ name: file.name, mimeType: file.mediaType, buffer: Buffer.from("abc") });
          await editor.getByText(file.name, { exact: true }).waitFor();
        }
        const result = await send(editor, label === "JSON" ? 500 : 400);
        if (media) assert.match(result.executed.headers.find(([name]) => name === "content-type")[1], new RegExp(`^${media}`));
        assert.equal(result.requestBytes === 0, label === "None");
        if (["Multipart form-data", "Binary file"].includes(label)) assert.equal(result.capture.withheld, true);
        console.log(`PASS Chromium sent ${label}`);
      }
      const started = Date.now();
      while (true) {
        const [row] = await sql`select "config" from "SavedRequest" where "id"=${request}`;
        if (row.config.advanced?.mode === "binary") {
          assert.deepEqual(row.config.advanced.binary, {});
          assert.equal(row.config.advanced.text.text, "Transport draft");
          assert.ok(!JSON.stringify(row.config).includes(file.base64));
          break;
        }
        assert.ok(Date.now() - started < 12000, "Auto Save did not persist the active body mode");
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      await editor.reload();
      await address(editor).waitFor();
      await tab(requestPanel, /^Body/).click();
      await editor.getByText("Select or reselect a file before sending.", { exact: true }).waitFor();
      await button(editor, "Send").click();
      await editor.getByText("Select a binary file before sending.", { exact: true }).waitFor();
      await editor.context().close();
    });

    await check("Live non-JSON generation, assertion execution, saved suite and workflow history", async () => {
      const headers = { origin, "x-studio-request": "1", "x-studio-workspace": workspace };
      const post = (path, data) => page.request.post(origin + "/api/" + path, { headers, data });
      const requestConfig = { url: target, method: "POST", payload: { kind: "text", text: "Plain sample" } };
      const assertions = [{ type: "status", expected: 400 }, { type: "type", expected: "object" }];
      const generation = { request: requestConfig, successStatus: 400, fields: [] };
      const generated = await post("playground/tests/generate", generation);
      assert.equal(generated.status(), 200);
      assert.equal((await generated.json()).tests.length, 1);
      const standalone = await post("playground/tests/assert", { request: requestConfig, assertions });
      assert.equal(standalone.status(), 200);
      assert.equal((await standalone.json()).result.status, "PASS");
      const suite = await post("workspace/automation/suites", { name: "Text suite", projectId: project,
        definition: { requestId: request, generation, cases: [{ name: "Text sample", request: requestConfig, assertions }] } });
      assert.equal(suite.status(), 201);
      const suiteRow = await suite.json();
      const workflow = await post("workspace/automation/workflows", { name: "Text workflow", projectId: project,
        definition: { timeoutMs: 10000, steps: [{ id: "sample", name: "Text sample", request: requestConfig, assertions }] } });
      assert.equal(workflow.status(), 201);
      const chainRow = await workflow.json();
      for (const [path, item] of [["playground/tests/run", suiteRow], ["playground/workflows/run", chainRow]]) {
        const result = await post(path, { saved: { id: item.id, projectId: project, revision: item.revision } });
        assert.equal(result.status(), 200);
        assert.ok((await result.json()).runId, "The scoped execution must write history");
      }
      const [history] = await sql`select count(*)::int as count from "TestRun" where ("suiteId"=${suiteRow.id} or "workflowId"=${chainRow.id}) and "status"='PASS'`;
      assert.equal(history.count, 2);

      const capture = await page.request.post(origin + "/api/playground/request", { headers: { ...headers, "x-studio-capture": "1" }, data: requestConfig });
      const { captureReceipt, ...snapshot } = await capture.json();
      delete snapshot.executed;
      assert.ok(captureReceipt);
      const options = { ignoredPaths: [], compareValues: true, toleranceMs: 100, tolerancePercent: 20 };
      const saved = await post("workspace/baselines", { projectId: project, requestId: request, name: "Text regression", definition: { receipt: captureReceipt, snapshot, options } });
      assert.equal(saved.status(), 200);
      const baseline = await saved.json();
      const comparison = await post("playground/regression", { id: baseline.id, revision: baseline.revision, projectId: project, options, request: requestConfig });
      assert.equal(comparison.status(), 200);
      assert.equal((await comparison.json()).historyError, undefined);
      const [regression] = await sql`select count(*)::int as count from "TestRun" where "baselineId"=${baseline.id} and "status"='PASS'`;
      assert.equal(regression.count, 1);
    });

    await check("Chromium OpenAPI import preserves editable paths and explicit XML examples", async () => {
      const imported = await open(1366, "light");
      await imported.goto(url("openapi"));
      const spec = JSON.stringify({ openapi: "3.0.3", info: { title: "XML fixture", version: "1" }, servers: [{ url: "http://127.0.0.1:4000" }],
        paths: { "/api/{id}": { post: { parameters: [{ in: "path", name: "id", required: true, schema: { type: "string", example: "register" } }],
          requestBody: { content: { "application/xml": { example: "<record/>" } } },
          responses: { 400: { description: "Sandbox expects JSON" } } } } } });
      await source(imported, "OpenAPI JSON specification", spec);
      await button(imported, "Validate and detect").click();
      await imported.getByRole("checkbox", { name: "Select POST /api/{id}" }).waitFor();
      await imported.getByRole("button", { name: "Use endpoint" }).click();
      await address(imported).waitFor();
      assert.ok((await address(imported).inputValue()).endsWith("/{id}"));
      const requestPanel = imported.getByRole("region", { name: "Request editor" });
      await tab(requestPanel, /^Path/).click();
      assert.equal(await imported.getByRole("textbox", { name: "Path parameter id" }).inputValue(), "register");
      await tab(requestPanel, /^Body/).click();
      assert.equal(await imported.getByRole("textbox", { name: "XML request body" }).innerText(), "<record/>");
      await send(imported, 400);
      await imported.context().close();
    });

    await check("Chromium downloads, search, copy, HTML, XML and binary viewer with loopback captures", async () => {
      const redacted = Object.fromEntries(Object.entries(captures).map(([key, capture]) => [key, playgroundRedactor([], [], [capture]).response(capture)]));
      const visual = await open(390, "dark");
      await visual.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
      await address(visual).fill(target);
      await tab(visual.getByRole("region", { name: "Request editor" }), /^Body/).click();
      await select(visual, "Body format", "None");
      let format = "html";
      await visual.route("**/api/playground/request", async (route) => route.fulfill({ json: redacted[format] }));
      await send(visual, 200);
      await tab(response(visual), "Preview").click();
      const frame = visual.frameLocator("iframe[title='Isolated HTML response preview']");
      await frame.getByRole("heading", { name: "Sandbox preview" }).waitFor();
      assert.equal(await visual.locator("iframe[title='Isolated HTML response preview']").getAttribute("sandbox"), "");
      await tab(response(visual), "Cookies").click();
      await response(visual).getByText("studio_fixture", { exact: true }).waitFor();
      await tab(response(visual), "Body").click();
      await button(response(visual), "Find").click();
      await response(visual).getByRole("searchbox", { name: "Find in response" }).fill("Sandbox");
      await response(visual).getByText("1 matches", { exact: true }).waitFor();
      await button(response(visual), "Copy response").click();
      assert.match(await visual.evaluate(() => navigator.clipboard.readText()), /Sandbox preview/);
      const download = visual.waitForEvent("download");
      await button(response(visual), "Download").click();
      const saved = await download;
      assert.equal(saved.suggestedFilename(), "response.html.txt");
      assert.match(await readFile(await saved.path(), "utf8"), /Sandbox preview/);
      format = "xml";
      await send(visual, 200);
      await response(visual).getByText("XML source", { exact: true }).waitFor();
      format = "binary";
      await send(visual, 200);
      await response(visual).getByText("Binary response", { exact: true }).waitFor();
      assert.equal(await button(response(visual), "Download").isDisabled(), true);
      format = "raster";
      await send(visual, 200);
      await tab(response(visual), "Preview").click();
      await response(visual).getByRole("img", { name: "Verified sandbox raster sample" }).waitFor();
      assert.equal(await response(visual).getByRole("img").evaluate((node) => node.naturalWidth), 1);
      await visual.screenshot({ path: join(output, "response-narrow-dark.png") });
      await visual.context().close();
    });

    await check("Chromium tools density and panel overflow at desktop and narrow sizes in both schemes", async () => {
      for (const [width, theme] of [[1366, "light"], [1366, "dark"], [390, "light"], [390, "dark"]]) {
        const visual = await open(width, theme);
        await select(visual, "Theme", theme === "light" ? "Light" : "Dark");
        assert.equal(await visual.locator("html").getAttribute("data-theme"), theme);
        for (const name of ["Tests", "Regression"]) {
          await button(tools(visual), name).click();
          const heading = visual.getByRole("heading", { name: name === "Tests" ? "Automated tests" : "Regression comparison", exact: true });
          await heading.waitFor();
          assert.ok(await visual.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await visual.screenshot({ path: join(output, `${name.toLowerCase()}-${width}-${theme}.png`) });
          if (name === "Tests") {
            await tab(visual, "Response assertions").click();
            await visual.getByRole("heading", { name: "Response Assertions", exact: true }).waitFor();
            await visual.screenshot({ path: join(output, `assertions-${width}-${theme}.png`) });
          }
        }
        for (const [view, heading] of [["chains", "Chained testing"], ["openapi", "OpenAPI Import"], ["environments", "Environments"], ["settings", "General"]]) {
          await visual.goto(url(view));
          await visual.getByRole("heading", { name: heading, exact: true }).first().waitFor();
          if (view === "environments") await visual.locator(".dp-environment-grid").waitFor();
          if (view === "chains") await visual.getByText("Loading environment…", { exact: true }).filter({ visible: true }).first().waitFor({ state: "hidden" });
          if (view === "settings") await visual.getByText("Loading workspace settings…", { exact: true }).filter({ visible: true }).first().waitFor({ state: "hidden" });
          assert.ok(await visual.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await visual.screenshot({ path: join(output, `${view}-${width}-${theme}.png`) });
        }
        await visual.context().close();
      }
    });
  } finally {
    await sql.transaction([
      sql`delete from "Workspace" where "id"=${workspace} and "name"='Advanced client fixture'`,
      sql`delete from "User" where "id"=${owner} and "email"=${email}`,
    ]);
    const [remaining] = await sql`select ((select count(*) from "Workspace" where "id"=${workspace}) + (select count(*) from "User" where "id"=${owner}))::int as count`;
    assert.equal(remaining.count, 0);
    console.log("PASS disposable workspace and user removed, including dependent records");
  }
  assert.deepEqual(failures, []);
}
