/** Purpose: Exercises Workbench tab and catalog races in Chromium with controlled HTTP fixtures. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const playwright = createRequire(import.meta.url).resolve(process.env.STUDIO_PLAYWRIGHT_MODULE || "playwright");
const playwrightModule = await import(pathToFileURL(playwright).href);
const chromium = playwrightModule.chromium ?? playwrightModule.default.chromium;

const id = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;
const [workspaceId, projectId, folderId, a, b] = [1, 2, 3, 4, 5].map(id);
const workspace = { id: workspaceId, name: "Lifecycle fixtures", role: "OWNER", type: "PERSONAL" };
const props = { user: { id: workspaceId, name: "Fixture", email: "fixture@example.test" }, initialWorkspaces: [workspace],
  initialWorkspace: workspace, initialProjectId: projectId, initialSection: "request", account: null, initialError: "", development: true };
const config = { headers: [], queries: [], auth: { type: "none" }, bodyText: "", needsSecrets: false };
const revision = (n) => new Date(n * 1000).toISOString();
const location = (id) => ({
  id, name: id === a ? "Request A" : "Request B", method: "GET", folderId: null,
  url: "http://127.0.0.1:4000/api/test", timeoutMs: 10000, config, revision: revision(0),
});
const records = new Map([[a, location(a)], [b, location(b)]]);
const catalog = () => {
  const summaries = (folderId) => [...records.values()].filter((record) => record.folderId === folderId)
    .map(({ id, name, method }) => ({ id, name, method }));
  return { projects: [{ id: projectId, name: "Project", description: "", requests: summaries(null),
    collections: [{ id: folderId, name: "Destination", parentCollectionId: null, children: [], requests: summaries(folderId) }] }] };
};

function hold() {
  let arrive, release, served;
  const entered = new Promise((resolve) => { arrive = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const returned = new Promise((resolve) => { served = resolve; });
  return { arrive, gate, release, served, returned, wait: () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Expected fixture request did not arrive")), 8000);
    void entered.then(() => { clearTimeout(timer); resolve(); });
  }) };
}

async function main() {
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { Workbench } from "@/features/workbench/workbench";
      createRoot(document.getElementById("root")).render(<Workbench {...${JSON.stringify(props)}} />);
    ` },
    bundle: true, write: false, loader: { ".css": "empty" }, define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "fixture-boundary", setup(api) {
      api.onResolve({ filter: /^(next\/(navigation|link)|node:util)$|\.module\.css$/ }, ({ path }) => ({ path, namespace: "fixture" }));
      api.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ resolveDir: process.cwd(), contents:
        path === "next/navigation" ? "export const useRouter = () => ({ refresh: () => location.reload() });"
          : path === "next/link" ? "import { createElement } from 'react'; export default ({ prefetch, ...props }) => createElement('a', props);"
            : path === "node:util" ? "export const isDeepStrictEqual = Object.is;" : "export default {};" }));
    } }],
  });
  const css = readFileSync(resolve("src/features/workbench/workbench.css"), "utf8");
  const server = createServer((request, reply) => {
    if (request.url === "/app.js") { reply.setHeader("Content-Type", "text/javascript"); reply.end(outputFiles[0].text); return; }
    if (request.url === "/workbench.css") { reply.setHeader("Content-Type", "text/css"); reply.end(css); return; }
    reply.setHeader("Content-Type", "text/html");
    reply.end('<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/workbench.css"><div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.STUDIO_CHROMIUM });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => { errors.push(error.message); console.error(error.message); });
    let deferredSave, deferredCatalog, deferredMove, deferredSend, unavailableId;
    let rev = 0;
    const saves = [];
    const moves = [];
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const respond = (json, status = 200) => route.fulfill({ json, status });
      switch (url.pathname) {
        case "/api/workspace/teams": return respond({ workspaces: [workspace] });
        case "/api/workspace/environments": return respond({ environments: [], activeId: null });
        case "/api/workspace/projects": {
          const response = catalog();
          if (!deferredCatalog) return respond(response);
          const deferred = deferredCatalog;
          deferredCatalog = undefined;
          deferred.arrive();
          await deferred.gate;
          await respond(response);
          deferred.served();
          return;
        }
        case "/api/workspace/requests": {
          if (request.method() === "GET") {
            const record = records.get(url.searchParams.get("requestId"));
            if (!record) return respond({ code: "request-missing", message: "Request deleted" }, 404);
            if (record.id === unavailableId) return respond({ message: "Temporary read failure" }, 503);
            return respond({ ...record, collectionId: record.folderId });
          }
          const patch = request.postDataJSON();
          const record = records.get(patch.requestId);
          saves.push(patch);
          if (record.folderId !== (patch.collectionId ?? null)) return respond({ message: "Folder no longer matches" }, 404);
          if (patch.revision !== record.revision) return respond({ code: "request-revision-conflict", message: "Request changed elsewhere" }, 409);
          if (deferredSave && patch.requestId === a) {
            const deferred = deferredSave;
            deferredSave = undefined;
            deferred.arrive();
            await deferred.gate;
          }
          Object.assign(record, patch.draft, { revision: revision(++rev) });
          return respond({ id: record.id, revision: record.revision });
        }
        case "/api/workspace/explorer-operations": {
          const input = request.postDataJSON();
          moves.push(input);
          if (deferredMove) {
            deferredMove.arrive();
            await deferredMove.gate;
            return respond({ message: "Fixture move failed" }, 409);
          }
          for (const { id } of input.resources) records.get(id).folderId = input.destinationId;
          return respond({ ...catalog(), resources: input.resources, removedRequests: [], removedFolders: [] });
        }
        case "/api/playground/request":
          deferredSend.arrive();
          await deferredSend.gate;
          return respond({ kind: "response", statusCode: 202, headers: [], body: "fixture reply", bodyFormat: "text", durationMs: 1 });
        default: return respond({}, 404);
      }
    });

    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const row = (id) => page.locator(`#dp-resource-${id}`);
    const active = (id) => page.locator(`#dp-request-tab-${id}[aria-selected="true"]`);
    const address = page.getByRole("textbox", { name: "Request URL" });
    const saved = page.locator('#dp-request-save-status[data-state="saved"]');
    const depth = (id) => page.locator(`[data-resource-id="${id}"]`).evaluate((el) => el.style.getPropertyValue("--dp-depth"));
    const until = (test, arg) => page.waitForFunction(test, arg);
    await row(a).click();
    await active(a).waitFor();
    const pendingSave = deferredSave = hold();
    await address.fill("http://127.0.0.1:4000/api/a");
    await pendingSave.wait();
    await row(b).click();
    await active(b).waitFor();
    assert.equal(await row(b).getAttribute("aria-pressed"), "true");
    await address.fill("http://127.0.0.1:4000/api/b");
    pendingSave.release();
    await saved.waitFor();
    assert.deepEqual(saves.slice(0, 2).map(({ requestId }) => requestId), [a, b]);
    assert.deepEqual([records.get(a).url, records.get(b).url], ["http://127.0.0.1:4000/api/a", "http://127.0.0.1:4000/api/b"]);
    console.log("PASS navigation and independent saves during Auto Save");

    await row(a).click();
    await active(a).waitFor();
    const beforeMove = records.get(a).revision;
    records.get(a).folderId = folderId;
    await address.fill("http://127.0.0.1:4000/api/a-moved");
    await saved.waitFor();
    assert.deepEqual(saves.slice(-2).map(({ collectionId, revision }) => [collectionId ?? null, revision]),
      [[null, beforeMove], [folderId, beforeMove]]);
    await page.getByRole("button", { name: "Folder: Destination" }).waitFor();
    assert.equal(await depth(a), "2");
    console.log("PASS stale parent recovery preserves the original revision and updates breadcrumbs");

    const oldRead = deferredCatalog = hold();
    await page.getByRole("button", { name: "Refresh Explorer" }).click();
    await oldRead.wait();
    await row(b).dragTo(row(folderId));
    await page.getByText("Resource moved.", { exact: true }).waitFor();
    oldRead.release();
    await oldRead.returned;
    await page.waitForLoadState("networkidle");
    assert.equal(await depth(b), "2");
    console.log("PASS a GET released after a committed move cannot overwrite the tree");

    const send = deferredSend = hold();
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await send.wait();
    const move = deferredMove = hold();
    await row(b).dragTo(page.getByRole("button", { name: "Project", exact: true }));
    await move.wait();
    assert.equal(await depth(b), "1");
    send.release();
    const responseBody = page.getByLabel("Response body", { exact: true }).filter({ hasText: "fixture reply" });
    await responseBody.waitFor();
    move.release();
    await page.getByText("Fixture move failed", { exact: true }).waitFor();
    assert.equal(await depth(b), "2");
    assert.ok(await responseBody.isVisible());
    assert.equal(moves.at(-1).destinationId, null);
    console.log("PASS only the optimistic tree changes roll back; a late editor response survives");

    unavailableId = b;
    await page.reload();
    await page.getByRole("button", { name: "Retry tabs" }).waitFor();
    assert.equal(await page.locator(`#dp-request-tab-${b}`).count(), 0);
    const key = `studio.workbench:${workspaceId}:${workspaceId}:${projectId}.openTabs`;
    await until(({ key, b }) => JSON.parse(localStorage.getItem(key) || "{}").ids?.includes(b), { key, b });
    unavailableId = undefined;
    await page.getByRole("button", { name: "Retry tabs" }).click();
    await page.locator(`#dp-request-tab-${b}`).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS temporary restore failures preserve references and can be retried");
  } finally {
    await browser?.close();
    await new Promise((done) => server.close(done));
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
