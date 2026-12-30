/** Purpose: Exercises the paired CLI and Workbench against a loopback fixture in a disposable development project. */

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
const integration = process.env.STUDIO_AGENT_INTEGRATION === "true";

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

let browser, seeded = false, runner, fixture, pair, worker;
const profile = "local-fixture-" + randomUUID();
const cli = (cmd, ...args) => spawn(process.execPath, ["packages/cli/dist/main.js", "agent", cmd, "--profile", profile,
  "--server", origin, ...args], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
const output = (process) => {
  let text = "";
  process.stdout.on("data", (chunk) => { text += chunk; });
  process.stderr.on("data", (chunk) => { text += chunk; });
  return () => text;
};
const finish = async (child) => {
  const result = child.exitCode ?? (await once(child, "exit"))[0];
  assert.equal(result, 0);
};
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
  if (!integration) {
    const { chromium } = await import(pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
    browser = await chromium.launch({ executablePath: process.env.STUDIO_CHROMIUM });
    const context = await browser.newContext({ viewport: { width: 1360, height: 768 }, colorScheme: "light" });
    const page = await context.newPage();
    page.setDefaultTimeout(65000);
    await page.routeWebSocket(/\/_next\/webpack-hmr/, () => {});
    page.on("response", (response) => {
      if (response.status() >= 400 && response.url().includes("/api/workspace/")) console.log(new URL(response.url()).pathname, response.status());
    });
    await context.addCookies([{ url: origin, name: "studio-session", value: token, httpOnly: true }]);
  }
  const page = browser?.contexts()[0].pages()[0];
  const button = (name) => page.getByRole("button", { name, exact: true });
  const request = randomUUID();
  let hits = 0;
  fixture = createServer((req, res) => {
    hits++;
    if (req.url === "/slow") return;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ name: "Agent fixture response", next: "users" }));
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const allowed = "http://127.0.0.1:" + fixture.address().port;
  const url = allowed + "/users";
  const config = { headers: [], queries: [], auth: { type: "none" }, needsSecrets: false };
  await sql`INSERT INTO "SavedRequest" (id,"projectId",name,method,url,"timeoutMs",config,"updatedAt") VALUES
      (${request},${project},'User lookup','GET',${url},30000,${JSON.stringify(config)},now())`;
  const api = (path, payload, user = token, custom = {}) => fetch(origin + "/api/" + path, {
    method: payload ? "POST" : "GET", headers: { origin, cookie: "studio-session=" + user, "x-studio-workspace": workspace,
      "x-studio-request": "1", "content-type": "application/json", ...custom }, body: payload && JSON.stringify(payload),
  });
  const navigate = (view) => page.goto(origin + "/?" + new URLSearchParams({ workspace, project, view }), { waitUntil: "domcontentloaded" });
  let code;
  if (integration) {
    code = (await (await api("workspace/agents", { action: "pair" })).json()).code;
  } else {
    await navigate("settings");
    await page.getByText("Integrations", { exact: true }).first().click();
    await button("Connect device").click();
    code = await page.getByLabel("Pairing code", { exact: true }).inputValue();
  }
  pair = cli("pair", "--stdin", "--name", "Fixture agent");
  const pairInfo = output(pair);
  pair.stdin.end(code + "\n");
  if (integration) {
    for (let i = 0; i < 25; i++) {
      const [pending] = (await (await api("workspace/agents")).json()).pending;
      if (pending && pairInfo().includes(pending.proof.slice(0, 12).toUpperCase())) {
        assert.equal((await api("workspace/agents", { action: "approve", id: pending.id, proof: pending.proof })).status, 200);
        break;
      }
      await sleep(400);
    }
  } else {
    await button("Approve device").waitFor();
    const fingerprint = pairInfo().match(/fingerprint ([A-F0-9]{12})/)?.[1];
    assert.ok(fingerprint);
    await page.getByText(fingerprint).waitFor();
    await button("Approve device").click();
  }
  await finish(pair);
  const devices = async () => {
    for (let i = 0; i < 3; i++) {
      const response = await api("workspace/agents");
      if (response.ok) return (await response.json()).devices;
      await sleep(500);
    }
    throw new Error("Device list unavailable.");
  };
  const device = (await devices())[0].id;
  assert.equal((await (await api("workspace/agents", null, viewerToken)).json()).devices.length, 0);
  assert.equal((await api("workspace/agents", { action: "revoke", id: device }, viewerToken)).status, 403);
  assert.equal((await fetch(origin + "/api/agent", { method: "POST", headers: { "content-type": "application/json",
    authorization: "Bearer studio_agent_" + randomBytes(32).toString("base64url") }, body: JSON.stringify({ action: "claim", code, name: "Other", platform: "win32", version: "0.2.0" }) })).status, 401);
  const start = (...args) => {
    runner = cli("start", "--allow", allowed, ...args);
    const info = output(runner);
    runner.on("exit", (code) => { if (code) console.log("Agent exit", code, info().slice(-140)); });
  };
  const waitForDevice = async () => {
    for (let i = 0; i < 25; i++) {
      if ((await devices())[0]?.status === "Connected") return;
      await sleep(500);
    }
    throw new Error("Device did not connect.");
  };
  start();
  if (integration) {
    await waitForDevice();
    assert.equal((await api("workspace/agents", { action: "rename", id: device, name: "Test laptop" })).status, 200);
  } else {
    await page.getByText("Connected", { exact: true }).first().waitFor();
    await button("Actions for Fixture agent").click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await page.getByLabel("Device name").fill("Test laptop");
    await button("Save").click();
    await button("Actions for Test laptop").waitFor();
    console.log("PASS pairing, fingerprint approval, single use, private device, CLI key store, connection and rename.");
    await button("APIs").click();
    await page.getByText("User lookup", { exact: true }).first().click();
    const selector = page.getByRole("button", { name: /^Execution target:/ });
    await selector.click();
    await page.getByRole("menuitemradio", { name: /Local · Test laptop/ }).click();
    await button("Send").click();
    await page.getByText("Agent fixture response", { exact: false }).first().waitFor();
    assert.ok(hits > 0);
    for (const [theme, width] of [["light",1360],["dark",390],["dark",1360],["light",390]]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({width, height: 820});
      await selector.waitFor();
      const layout = await page.evaluate(() => {
        const el = document.querySelector(".dp-context-actions");
        return { width: el.clientWidth, scroll: el.scrollWidth, scheme: getComputedStyle(document.documentElement).colorScheme };
      });
      console.log("Workbench", theme, width, layout);
      assert.ok(layout.scroll <= layout.width + 2);
      await selector.click();
      await page.keyboard.press("Escape");
    }
    await page.setViewportSize({width: 1360, height: 820});
  }
  const run = async (path, body, id = randomUUID(), extra = {}) => {
    const response = await api("playground/" + path, body, token, { "x-studio-device": device, "x-studio-history-project": project,
      "x-studio-history-request": request, "x-studio-execution": id, ...extra });
    const data = await response.json();
    if (!response.ok) console.log(path, response.status, data.message);
    return data;
  };
  const get = { method: "GET", url, timeoutMs: 30000 };
  if (process.env.STUDIO_AGENT_WORKER === "true") {
    await finish(cli("stop"));
    if (runner.exitCode === null && !runner.signalCode) await once(runner, "exit");
    start("--headless", "--workspace", workspace, "--project", project, "--types", "suites,request");
    await waitForDevice();
    assert.ok((await devices())[0].permissions.headless);
    assert.notEqual((await run("request", get)).kind, "response");
    const suite = randomUUID();
    const test = { id: "manual-fixture", name: "Local fixture", request: get, assertions: [{ type: "status", expected: 200 }] };
    await sql.transaction([
      sql`INSERT INTO "TestSuite" (id,"projectId",name,"updatedAt") VALUES (${suite},${project},'Fixture suite',now())`,
      sql`INSERT INTO "TestCase" (id,"suiteId",position,name,definition,"updatedAt") VALUES (${randomUUID()},${suite},0,'Local fixture',${JSON.stringify(test)}::jsonb,now())`,
    ]);
    worker = spawn(process.execPath, ["--conditions=react-server", "--import=tsx", "scripts/ci-worker.ts"], {
      env: { ...process.env, NODE_ENV: "development", STUDIO_CI_WORKSPACE_SCOPE: workspace }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    const log = output(worker);
    for (let i = 0; i < 40 && !log().includes("worker ready"); i++) await sleep(500);
    assert.ok(log().includes("worker ready"), "Scoped worker did not start.");
    const credential = await (await api("workspace/ci-credentials", { action: "create", name: "Local test", type: "personal", projectId: project, permission: "EXECUTE", days: 1 })).json();
    assert.ok(credential.secret);
    const runCli = spawn(process.execPath, ["packages/cli/dist/main.js", "run", "suite", "--id", suite, "--device", device,
      "--server", origin, "--project", project, "--timeout", "90"], { env: { ...process.env, STUDIO_TOKEN: credential.secret }, windowsHide: true });
    const logs = output(runCli);
    try { await finish(runCli); } catch (error) { console.log(logs().slice(-180)); throw error; }
    const [{ state, result }] = await sql`SELECT state,result FROM "CiJob" WHERE "workspaceId"=${workspace}::uuid AND source='CLI'`;
    assert.equal(state, "PASSED");
    assert.equal(result.device, "Test laptop");
    assert.ok(!JSON.stringify(result).includes("Agent fixture response"));
    const schedule = (await (await api("workspace/schedules", { action: "create", projectId: project, targetId: request,
      targetKind: "requests", name: "Private fixture", localDeviceId: device, cadence: "interval", intervalMinutes: 60, timezone: "UTC" })).json()).schedule;
    assert.ok(schedule);
    const operation = randomUUID();
    assert.equal((await api("workspace/schedules", { action: "run", projectId: project, id: schedule.id, revision: schedule.revision, operation })).status, 200);
    for (let i = 0; i < 60; i++) {
      const [row] = await sql`SELECT state FROM "CiJob" WHERE id=${operation}::uuid AND "workspaceId"=${workspace}::uuid`;
      if (row?.state === "PASSED") break;
      assert.ok(["RUNNING","QUEUED"].includes(row?.state));
      await sleep(750);
    }
    assert.equal((await sql`SELECT state FROM "CiJob" WHERE id=${operation}::uuid AND "workspaceId"=${workspace}::uuid`)[0].state, "PASSED");
    console.log("PASS scoped worker, headless opt-in, personal CLI token, private result and scheduled execution.");
  }
  if (process.env.STUDIO_AGENT_WORKER !== "true" && !process.env.STUDIO_AGENT_RESUME) {
  if (!integration || !process.env.STUDIO_AGENT_RESUME) {
  const outcome = await run("tests/assert", { request: get, assertions: [{type: "status", expected: 200}] });
  assert.equal(outcome.result?.status, "PASS");
  const suite = await run("tests/run", { config: { request: get, fields: [], successStatus: 200 } });
  assert.equal(suite.summary?.passed, 1);
  const flow = await run("workflows/run", { timeoutMs: 40000, steps: [
    { id: "first", name: "Get", assertions: [{type: "status", expected: 200}], request: get, extract: [{ name: "next", path: "body.next" }] },
    { id: "second", name: "Follow", assertions: [{type: "status", expected: 200}], request: { ...get, url: allowed + "/{{next}}" } },
  ] });
  assert.equal(flow.steps?.[1].status, "PASS");
  const local = await sql`SELECT source,"localDeviceName",evidence FROM "TestRun" WHERE "projectId"=${project}::uuid`;
  assert.ok(local.length >= (integration ? 3 : 4), "Expected all four local executions in History.");
  assert.ok(local.length >= (integration ? 3 : 4) && local.every((row) => row.source === "LOCAL" && row.localDeviceName === "Test laptop" && row.evidence.omitted));
  }
  const contractApi = async (body) => {
    const response = await api("workspace/contracts?project=" + project, body && { ...body, projectId: project });
    assert.equal(response.status, 200, (await response.clone().json()).message);
    return response.json();
  };
  const spec = { openapi: "3.1.0", info: { title: "Users", version: "1" }, paths: { "/users": { get: {
    responses: { 200: { description: "OK", content: { "application/json": { schema: {
      type: "object", required: ["name"], properties: { name: { type: "integer" } },
    } } } } },
  } } } };
  const source = JSON.stringify(spec);
  const { digest } = await contractApi({ action: "preview", format: "json", source });
  const contract = (await contractApi({ action: "import", name: "Local contract", description: "", format: "json", label: "Original", source, digest })).id;
  const review = async (data) => contractApi({ ...data, contract, revision: (await contractApi()).find((item) => item.id === contract).updatedAt });
  await review({ action: "approve", to: 1 });
  await review({ action: "policy", mode: "enforce", failViolation: true, failBreaking: false });
  const checked = await run("request", get, randomUUID(), { "x-studio-capture": "1" });
  assert.ok(checked.runId, "Missing local contract history record.");
  const findings = await sql`SELECT status,issues FROM "ContractCheck" WHERE "runId"=${checked.runId}::uuid`;
  assert.equal(findings[0]?.status, "Violation");
  assert.deepEqual(findings[0].issues, []);
  const { captureReceipt, runId, historyError, executed, ...snapshot } = checked;
  assert.ok(captureReceipt && executed && runId && !historyError);
  const comparison = await run("regression", { projectId: project, request: get, receipt: captureReceipt, snapshot,
    options: { ignoredPaths: [], compareValues: true, toleranceMs: 10000, tolerancePercent: 100 } });
  assert.ok(comparison.result, "Expected a local regression result.");
  console.log("PASS local contract enforcement and regression comparison.");
  const synced = await run("request", get, randomUUID(), { "x-studio-retain": "1" });
  assert.equal((await sql`SELECT evidence FROM "TestRun" WHERE id=${synced.runId}::uuid`)[0].evidence.execution.body.name, "Agent fixture response");
  const cloud = await api("playground/request", get);
  assert.notEqual((await run("request", get, randomUUID(), { "x-studio-history-project": otherProject })).kind, "response");
  assert.equal(cloud.status, 400);
  const id = randomUUID();
  const slow = run("request", { ...get, url: allowed + "/slow" }, id);
  for (let i = 0; i < 30; i++) {
    if ((await sql`SELECT id FROM "LocalJob" WHERE "executionId"=${id}::uuid AND state='RUNNING'`).length) break;
    await sleep(300);
  }
  assert.equal((await api("playground/cancel", { id }, token, { "x-studio-device": device,
    "x-studio-history-project": project, "x-studio-execution": id })).status, 202);
  assert.equal((await slow).kind, "cancelled");
  }
  if (!process.env.STUDIO_AGENT_RESUME && !process.env.STUDIO_AGENT_WORKER) console.log("PASS local execution, assertions, suite, workflow extraction, history privacy, explicit sync, cloud rejection and cancellation.");
  if (integration) {
    assert.equal((await api("workspace/agents", { action: "disconnect", id: device })).status, 200);
  } else {
    await navigate("settings");
    await page.getByText("Integrations", { exact: true }).first().click();
    await button("Actions for Test laptop").click();
    await page.getByRole("menuitem", { name: "Disconnect" }).click();
    await button("Disconnect").click();
    await page.getByText("Disconnected", { exact: true }).first().waitFor();
  }
  assert.notEqual((await run("request", get)).kind, "response");
  if (runner.exitCode === null && !runner.signalCode) await once(runner, "exit");
  start();
  if (integration) {
    await waitForDevice();
    assert.equal((await api("workspace/agents", { action: "revoke", id: device })).status, 200);
  } else {
    await page.getByText("Connected", { exact: true }).first().waitFor();
    await button("Actions for Test laptop").click();
    await page.getByRole("menuitem", { name: "Revoke" }).click();
    await button("Revoke").click();
    await button("Actions for Test laptop").waitFor({ state: "detached" });
  }
  assert.notEqual((await run("request", get)).kind, "response");
  if (runner.exitCode === null && !runner.signalCode) await once(runner, "exit");
  assert.equal((await devices()).length, 0);
  console.log("PASS disconnect, unavailable, reconnect and revoke.");
} catch (error) {
  console.error(error.message.split('\n')[0].slice(0, 140), error.stack?.split("\n").find((line) => line.includes("local-agent.mjs:")));
  process.exitCode = 1;
} finally {
  if (worker && worker.exitCode === null && !worker.signalCode) { worker.kill(); await once(worker, "exit"); }
  if (pair && pair.exitCode === null && !pair.signalCode) pair.kill();
  if (runner && runner.exitCode === null && !runner.signalCode) { runner.kill(); await once(runner, "exit"); }
  fixture?.closeAllConnections();
  fixture?.close();
  await browser?.close();
  if (pair) await finish(cli("remove")).catch(() => undefined);
  if (seeded) {
    await sql.transaction([
      sql`DELETE FROM "OutboundExecution" WHERE "workspaceId"=${workspace}::uuid`,
      sql`DELETE FROM "CiJob" WHERE "workspaceId"=${workspace}::uuid`,
      sql`DELETE FROM "CiWorker" WHERE "workspaceId"=${workspace}::uuid`,
      sql`DELETE FROM "CiCredentialEvent" WHERE "workspaceId"=${workspace}::uuid`,
      sql`DELETE FROM "CiCredential" WHERE "workspaceId"=${workspace}::uuid`,
      sql`DELETE FROM "Workspace" WHERE id=${workspace}::uuid`,
      sql`DELETE FROM "User" WHERE id IN (${actor}::uuid,${viewer}::uuid)`,
    ]);
    assert.equal((await sql`SELECT count(*)::int AS count FROM "Workspace" WHERE id=${workspace}::uuid`)[0].count, 0);
    console.log("Disposable workspace fixtures removed.");
  }
}
