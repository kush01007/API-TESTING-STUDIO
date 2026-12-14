/** Purpose: Exercises Workbench Explorer operations and tab lifecycle races in Chromium. */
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
let nextId = 6;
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
const folders = new Map([[folderId, { id: folderId, name: "Destination", parentCollectionId: null }]]);
const catalog = () => {
  const summaries = (folderId) => [...records.values()].filter((record) => record.folderId === folderId)
    .map(({ id, name, method }) => ({ id, name, method }));
  const children = (parentCollectionId) => [...folders.values()].filter((folder) => folder.parentCollectionId === parentCollectionId)
    .map((folder) => ({ ...folder, children: children(folder.id), requests: summaries(folder.id) }));
  return { projects: [{ id: projectId, name: "Project", description: "", requests: summaries(null),
    collections: children(null) }] };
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
    let folderRenames = 0;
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
          if (request.method() === "POST") {
            const saved = { id: id(nextId++), name: patch.name, folderId: patch.collectionId ?? null,
              incomplete: true, method: null, url: null, timeoutMs: null, config: null, revision: revision(++rev) };
            records.set(saved.id, saved);
            return respond({ id: saved.id, revision: saved.revision }, 201);
          }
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
        case "/api/workspace/collections": {
          const input = request.postDataJSON();
          if (request.method() === "PATCH") {
            const folder = folders.get(input.collectionId);
            if (!folder) return respond({ message: "Fixture folder missing" }, 404);
            folder.name = input.name;
            folderRenames++;
            return respond(folder);
          }
          const folder = { id: id(nextId++), name: input.name, parentCollectionId: input.parentCollectionId ?? null };
          folders.set(folder.id, folder);
          return respond(folder, 201);
        }
        case "/api/workspace/explorer-operations": {
          const input = request.postDataJSON();
          moves.push(input);
          if (deferredMove) {
            const deferred = deferredMove;
            deferredMove = undefined;
            deferred.arrive();
            await deferred.gate;
            return respond({ message: "Fixture move failed" }, 409);
          }
          function copyResource(kind, sourceId, parent, suffix) {
            const target = id(nextId++);
            if (kind === "request") {
              const source = records.get(sourceId);
              records.set(target, { ...source, id: target, name: source.name + suffix, folderId: parent });
            } else {
              const source = folders.get(sourceId);
              folders.set(target, { ...source, id: target, name: source.name + suffix, parentCollectionId: parent });
              for (const child of folders.values()) if (child.parentCollectionId === sourceId) copyResource("folder", child.id, target, "");
              for (const child of records.values()) if (child.folderId === sourceId) copyResource("request", child.id, target, "");
            }
            return { kind, id: target };
          }
          const affected = input.resources.map(({ kind, id }) => {
            if (input.operation !== "move") {
              const siblingParent = kind === "folder" ? folders.get(id).parentCollectionId : records.get(id).folderId;
              return copyResource(kind, id, input.operation === "duplicate" ? siblingParent : input.destinationId, " copy");
            }
            if (kind === "request") records.get(id).folderId = input.destinationId;
            else folders.get(id).parentCollectionId = input.destinationId;
            return { kind, id };
          });
          return respond({ ...catalog(), resources: affected, removedRequests: [], removedFolders: [] });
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
    await page.getByRole("button", { name: "Explorer more actions" }).click();
    await page.getByRole("menuitem", { name: "Refresh Explorer" }).click();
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
    console.log("PASS temporary restore failures preserve references and can be retried");

    const pressName = async (label, value) => {
      const input = page.getByRole("textbox", { name: label, exact: true });
      await input.fill(value);
      await input.press("Enter");
    };
    const menuAction = async (resource, action) => {
      await resource.click({ button: "right" });
      await page.getByRole("menuitem", { name: action, exact: true }).click();
    };
    await menuAction(row(projectId), "New request");
    await pressName("Request name", "Root draft");
    await page.getByText("Request created.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Incomplete Root draft" }).waitFor();
    const root = [...records.values()].find(({ name }) => name === "Root draft");
    assert.equal(root.folderId, null);
    assert.equal(root.incomplete, true);
    await menuAction(row(folderId), "New folder");
    await pressName("Folder name", "Nested folder");
    await page.getByText("Folder created.", { exact: true }).waitFor();
    const nestedButton = page.getByRole("button", { name: "Nested folder", exact: true });
    await nestedButton.waitFor();
    const nested = [...folders.values()].find(({ name }) => name === "Nested folder");
    assert.equal(nested.parentCollectionId, folderId);
    await nestedButton.hover();
    await page.getByRole("button", { name: "New request in Nested folder", exact: true }).click();
    await pressName("Request name", "Nested draft");
    await page.getByText("Request created.", { exact: true }).waitFor();
    const nestedDraft = [...records.values()].find(({ name }) => name === "Nested draft");
    assert.equal(nestedDraft.folderId, nested.id);
    await menuAction(nestedButton, "Duplicate");
    await page.getByRole("button", { name: "Nested folder copy", exact: true }).waitFor();
    const duplicate = [...folders.values()].find(({ name }) => name === "Nested folder copy");
    assert.equal(duplicate.parentCollectionId, folderId);
    assert.ok([...records.values()].some(({ name, folderId }) => name === "Nested draft" && folderId === duplicate.id));
    await page.getByRole("button", { name: "Collapse Nested folder", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "Nested folder copy", exact: true }).count(), 1);
    await page.reload();
    await page.getByRole("button", { name: "Expand Nested folder", exact: true }).waitFor();
    console.log("PASS root and nested naming, folder shortcut, sibling duplication and expansion restoration");

    await row(a).click();
    await active(a).waitFor();
    await row(b).click({ modifiers: ["Shift"] });
    assert.equal(await row(a).getAttribute("aria-pressed"), "true");
    assert.equal(await row(b).getAttribute("aria-pressed"), "true");
    await row(b).press("Control+c");
    await row(projectId).press("Control+v");
    await page.getByRole("button", { name: "GET Request A copy" }).waitFor();
    assert.deepEqual(moves.at(-1), { projectId, operation: "copy", resources: [{ kind: "request", id: a }, { kind: "request", id: b }], destinationId: null });
    await row(b).click({ modifiers: ["Control"] });
    assert.equal(await row(b).getAttribute("aria-pressed"), "false");
    await row(a).press("Control+x");
    await nestedButton.press("Control+v");
    await page.getByRole("button", { name: "Folder: Nested folder" }).waitFor();
    assert.equal(records.get(a).folderId, nested.id);
    await menuAction(row(a), "Move to…");
    const dialog = page.getByRole("dialog", { name: "Move resources" });
    assert.ok(await dialog.getByRole("button", { name: "Destination folder: Project root" }).isVisible());
    await dialog.getByRole("button", { name: "Move", exact: true }).click();
    await page.getByRole("button", { name: "Folder: Project root" }).waitFor();
    assert.equal(records.get(a).folderId, null);
    console.log("PASS range and toggle selection, atomic clipboard payloads, move dialog and breadcrumbs");

    const tab = (id) => page.locator(`#dp-request-tab-${id}`);
    const writeCount = saves.length + moves.length;
    await tab(b).dragTo(tab(a));
    await until(({ key, a, b }) => {
      const ids = JSON.parse(localStorage.getItem(key) || "{}").ids ?? [];
      return ids.indexOf(b) >= 0 && ids.indexOf(b) < ids.indexOf(a);
    }, { key, a, b });
    assert.equal(saves.length + moves.length, writeCount);
    await page.reload();
    await active(a).waitFor();
    assert.ok((await tab(b).boundingBox()).x < (await tab(a).boundingBox()).x);
    await page.getByRole("button", { name: "New request", exact: true }).click();
    await address.fill("http://127.0.0.1:4000/api/temporary");
    await page.getByRole("button", { name: /^Close Untitled request/ }).click();
    const dirty = page.getByRole("dialog");
    await dirty.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await address.inputValue(), "http://127.0.0.1:4000/api/temporary");
    await page.getByRole("button", { name: /^Close Untitled request/ }).click();
    await dirty.getByRole("button", { name: "Don't Save", exact: true }).click();
    assert.equal(await page.getByRole("tab", { name: /Untitled request/ }).count(), 0);
    const rename = page.getByRole("textbox", { name: "Rename folder", exact: true });
    await row(folderId).press("F2");
    await rename.fill("Cancelled folder name");
    await rename.press("Escape");
    await rename.waitFor({ state: "hidden" });
    assert.equal(folderRenames, 0);
    await row(folderId).press("F2");
    await rename.fill(" ");
    await rename.press("Enter");
    assert.equal(await rename.getAttribute("aria-invalid"), "true");
    await page.getByRole("searchbox", { name: "Find requests" }).click();
    await rename.waitFor({ state: "hidden" });
    assert.equal(folderRenames, 0);
    await row(folderId).press("F2");
    await rename.press("Enter");
    await rename.waitFor({ state: "hidden" });
    assert.equal(folderRenames, 0);
    await row(folderId).press("F2");
    await rename.fill("Click confirmed folder");
    await page.getByRole("searchbox", { name: "Find requests" }).click();
    await page.getByRole("button", { name: "Click confirmed folder", exact: true }).waitFor();
    assert.equal(folderRenames, 1);
    await row(folderId).press("F2");
    await rename.fill("Tab confirmed folder");
    await page.keyboard.press("Tab");
    assert.ok(await rename.isVisible());
    await page.keyboard.press("Tab");
    await page.getByRole("button", { name: "Tab confirmed folder", exact: true }).waitFor();
    assert.equal(folderRenames, 2);
    console.log("PASS Escape, blank and unchanged Enter, click-away and keyboard focus exit during folder rename");
    assert.deepEqual(errors, []);
    console.log("PASS tab reorder and active restoration without writes, and dirty tab protection");
  } finally {
    await browser?.close();
    await new Promise((done) => server.close(done));
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
