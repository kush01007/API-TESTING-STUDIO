/** Purpose: Captures comparable Phase 1 Workbench, preview and legacy states in Chromium. */
import assert from "node:assert/strict";
import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const stage = process.argv[2];
assert(["before", "after"].includes(stage), "Pass before or after as the capture stage.");
const destination = resolve(process.argv[3] ?? join(tmpdir(), "api-studio-phase-one"), stage);
const require = createRequire(import.meta.url);
const without = (record, keys) => Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
const modulePath = require.resolve(process.env.STUDIO_PLAYWRIGHT_MODULE || "playwright");
const playwright = await import(pathToFileURL(modulePath).href);
const chromium = playwright.chromium ?? playwright.default.chromium;
const baseline = stage === "before" ? process.env.STUDIO_VISUAL_BASELINE : undefined;
const changed = new Set(baseline ? execFileSync("git", ["diff", "--name-only", baseline, "--", "src"], { encoding: "utf8" }).trim().split(/\r?\n/) : []);
const source = (path) => baseline && changed.has(path)
  ? execFileSync("git", ["show", `${baseline}:${path}`], { encoding: "utf8" }) : readFile(path, "utf8");
const globalSource = resolve("src/app/globals.css");
const compiler = await compile(await readFile(globalSource, "utf8"), { base: dirname(globalSource), onDependency() {} });
const css = compiler.build(new Scanner({ sources: [{ base: resolve("src"), pattern: "**/*.{ts,tsx}", negated: false }] }).scan());
const app = await build({
  stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import { createRoot } from "react-dom/client";
    import { Workbench } from "@/features/workbench/workbench";
    import { DesignStudio } from "@/features/design-preview/design-studio";
    import { Playground } from "@/features/playground/playground";
    import { demoProjects, defaultTabs } from "@/features/design-preview/demo-data";
    const params = new URLSearchParams(location.search);
    const surface = params.get("surface");
    const role = params.get("role") === "viewer" ? "VIEWER" : "OWNER";
    const user = { id: "maya", name: "Maya Chen", email: "maya.chen@example.test" };
    const workspace = { id: "northstar", name: "Northstar Labs", type: "TEAM", role };
    const personal = { id: "personal", name: "Personal workspace", type: "PERSONAL", role: "OWNER" };
    const activeWorkspace = params.get("workspace") === "personal" ? personal : workspace;
    const view = params.get("view") === "projects" ? "projects" : "request";
    const project = params.get("project") ?? (activeWorkspace === personal ? "scratch" : "commerce");
    const props = { user, initialWorkspace: activeWorkspace, initialWorkspaces: [workspace, personal], initialProjectId: project,
      initialSection: view, initialError: "", account: null, development: true };
    const records = new Map();
    const requestIds = new Map();
    const summary = (request, collectionId) => {
      const { name, method, url, body, headers, params } = request.draft;
      const id = "11111111-1111-4111-8111-" + String(records.size + 1).padStart(12, "0");
      requestIds.set(request.id, id);
      records.set(id, { id, name, method, url, collectionId, revision: "2026-12-14T00:00:00.000Z",
        timeoutMs: 10000, config: { headers: headers.map(({ name, value }) => ({ key: name, value })),
          queries: params.map(({ name, value }) => ({ key: name, value })), auth: { type: "none" }, bodyText: body, needsSecrets: false } });
      return { id, name, method };
    };
    const catalog = demoProjects.map(({ id, workspace, name, description, folders }) => ({ id, workspace, name, description, requests: [],
      collections: folders.map(({ id, name, requests }) => ({ id, name, children: [], parentCollectionId: null,
        requests: requests.map((request) => summary(request, id)) })) }));
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = new URL(input, location.href);
      switch (url.pathname) {
        case "/api/workspace/teams": return Response.json(url.searchParams.has("workspaceId")
          ? { workspace, members: [], invitations: [] } : { workspaces: [workspace, personal] });
        case "/api/workspace/projects": {
          const scope = new Headers(options?.headers).get("x-studio-workspace");
          if (!options?.method || options.method === "GET") return Response.json({ projects: catalog.filter((item) => item.workspace === scope) });
          if (role !== "OWNER") return Response.json({ message: "Editing is unavailable" }, { status: 403 });
          const { projectId, name, description } = JSON.parse(options.body);
          if (options.method === "POST") {
            catalog.push({ id: "new-fixture-project", workspace: scope, name, description, requests: [], collections: [] });
            return Response.json({ id: "new-fixture-project" }, { status: 201 });
          }
          const index = catalog.findIndex((item) => item.id === projectId && item.workspace === scope);
          if (index < 0) return Response.json({}, { status: 404 });
          if (options.method === "DELETE") catalog.splice(index, 1);
          if (options.method === "PATCH") Object.assign(catalog[index], { name, description });
          return Response.json({ id: projectId });
        }
        case "/api/workspace/requests": return Response.json(records.get(url.searchParams.get("requestId")) ?? {}, { status: records.has(url.searchParams.get("requestId")) ? 200 : 404 });
        case "/api/workspace/environments": {
          const staging = { id: "staging", name: "Staging", updatedAt: "2026-12-14T00:00:00.000Z" };
          return Response.json(url.searchParams.has("environmentId") ? { ...staging, variables: [
            { id: "base-url", name: "baseUrl", enabled: true, type: "text", value: "http://127.0.0.1:4000" },
            { id: "api-token", name: "apiToken", enabled: true, type: "secret", configured: true },
          ] } : { environments: [staging], activeId: staging.id });
        }
        case "/api/playground/request": return Response.json({ kind: "response", statusCode: 201, durationMs: 124,
          headers: [["content-type", "application/json; charset=utf-8"], ["x-request-id", "req_9e31f0a8"],
            ["cache-control", "no-store"], ["x-content-type-options", "nosniff"]],
          bodyFormat: "json", body: { user: { id: "usr_2f84a9c1", email: "maya.chen@example.test", name: "Maya Chen",
            role: "customer", emailVerified: false, createdAt: "2026-06-18T09:41:22Z" }, message: "Account created successfully" } });
      }
      if (url.pathname.startsWith("/api/")) return Response.json({}, { status: 404 });
      return realFetch(input, options);
    };
    const key = "studio.workbench:maya:northstar:commerce.openTabs";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ ids: defaultTabs.map((id) => requestIds.get(id)), activeId: requestIds.get(defaultTabs[0]) }));
    const root = createRoot(document.getElementById("root"));
    if (surface === "preview") root.render(<DesignStudio initialScope={{ workspace: "northstar", project: "commerce", view: view === "projects" ? "projects" : "apis" }} />);
    else if (surface === "legacy") root.render(<Playground {...props} />);
    else root.render(<Workbench {...props} />);
  ` },
  bundle: true, write: false, jsx: "automatic", loader: { ".css": "empty" }, define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "fixture-boundary", setup(api) {
    api.onResolve({ filter: /^(next\/(navigation|link)|node:util)$|\.module\.css$/ }, ({ path }) => ({ path, namespace: "fixture" }));
    api.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ resolveDir: process.cwd(), contents:
      path === "next/navigation" ? "export const useRouter = () => ({ refresh: () => location.reload() });"
        : path === "next/link" ? "import { createElement } from 'react'; export default ({ prefetch, ...props }) => createElement('a', props);"
          : path === "node:util" ? "export const isDeepStrictEqual = Object.is;" : "export default {};" }));
  } }, { name: "baseline", setup(api) {
    api.onLoad({ filter: /\.[cm]?tsx?$/ }, async ({ path }) => {
      const file = relative(process.cwd(), path).replaceAll("\\", "/");
      if (changed.has(file)) return { contents: await source(file), loader: file.endsWith("tsx") ? "tsx" : "ts" };
    });
  } }],
});

const workbenchCss = await source("src/features/workbench/workbench.css");
const previewCss = await readFile("src/features/design-preview/design-preview.css", "utf8");
const font = async (kind, filename) => readFile(join(dirname(require.resolve(`geist/font/${kind}`)), "fonts", `geist-${kind}`, filename));
const files = new Map([
  ["/app.js", ["text/javascript", app.outputFiles[0].text]],
  ["/app.css", ["text/css", `${css}\n
    @font-face{font-family:Geist;src:url('/geist.woff2');font-weight:100 900}
    @font-face{font-family:GeistMono;src:url('/mono.woff2');font-weight:100 900}
    :root{--font-geist-sans:Geist;--font-geist-mono:GeistMono}`]],
  ["/workbench.css", ["text/css", workbenchCss]],
  ["/preview.css", ["text/css", previewCss]],
  ["/geist.woff2", ["font/woff2", await font("sans", "Geist-Variable.woff2")]],
  ["/mono.woff2", ["font/woff2", await font("mono", "GeistMono-Variable.woff2")]],
]);
const server = createServer((request, response) => {
  const file = files.get(request.url);
  if (file) { response.setHeader("Content-Type", file[0]); response.end(file[1]); return; }
  const params = new URL(request.url, "http://localhost").searchParams;
  const surface = params.get("surface");
  const style = (surface === "workbench" || params.has("mixed") ? '<link rel="stylesheet" href="/workbench.css">' : "") +
    (surface === "preview" ? '<link rel="stylesheet" href="/preview.css">' : "");
  response.setHeader("Content-Type", "text/html");
  response.end(`<!doctype html><html lang="en" class="h-full antialiased"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css">${style}<body class="min-h-full flex flex-col"><div id="root"></div><script src="/app.js"></script>`);
});

async function saveScreenshot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot({ path: join(destination, `${name}.png`), animations: "disabled" });
}

async function verifyShell(page, base, size, colorScheme) {
  const name = `${size}-${colorScheme}`;
  const touch = size === "touch";
  const activate = (locator) => touch ? locator.tap() : locator.click();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const action = (name) => page.getByRole("menuitem", { name, exact: true });
  const menuBounds = async () => {
    const box = await page.getByRole("menu").boundingBox();
    const { width, height } = page.viewportSize();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
  };
  await page.goto(`${base}?surface=workbench&view=projects`);
  const rail = page.getByRole("navigation", { name: "Studio navigation" });
  const manage = rail.getByRole("button", { name: "Manage", exact: true });
  const help = rail.getByRole("button", { name: "Help", exact: true });
  assert.ok((await help.boundingBox()).y > (await manage.boundingBox()).y);
  if (!touch) {
    await help.hover();
    await page.getByRole("tooltip", { name: "Help" }).waitFor();
  }
  await activate(help);
  await page.getByRole("dialog", { name: "About API Testing Studio" }).waitFor();
  await saveScreenshot(page, `help-${name}`);
  await activate(button("Done"));
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Help");

  await activate(button("Maya Chen account menu"));
  await action("Workspace settings").waitFor();
  await menuBounds();
  await saveScreenshot(page, `account-menu-${name}`);
  await activate(action("Create team workspace"));
  await page.getByRole("dialog", { name: "Create team workspace" }).getByRole("button", { name: "Cancel", exact: true }).click();
  await activate(button("Maya Chen account menu"));
  await activate(action("Workspace settings"));
  assert.equal(await manage.getAttribute("aria-current"), "page");
  await page.getByRole("heading", { name: "Workspace settings", exact: true }).waitFor();
  await activate(rail.getByRole("button", { name: "Projects", exact: true }));

  const projects = page.getByRole("list", { name: "Workspace projects" });
  const search = page.getByRole("searchbox", { name: "Search projects" });
  await search.fill("inventory");
  assert.equal(await projects.getByRole("listitem").count(), 1);
  assert.equal(await projects.locator("mark").textContent(), "inventory");
  await search.fill("missing fixture");
  await activate(button("Clear search"));
  assert.equal(await projects.getByRole("listitem").count(), 3);

  const projectActions = button("Actions for Commerce API");
  await activate(projectActions);
  await menuBounds();
  const duplicate = action("Duplicate project");
  assert.equal(await duplicate.getAttribute("aria-disabled"), "true");
  const hintId = await duplicate.getAttribute("aria-describedby");
  assert.match(await duplicate.evaluate((item, id) => item.ownerDocument.getElementById(id).textContent, hintId), /pending/i);
  await duplicate.focus();
  await duplicate.press("Enter");
  assert.ok(await action("Edit project").isVisible());
  await saveScreenshot(page, `project-menu-${name}`);
  await activate(action("Edit project"));
  const edit = page.getByRole("dialog", { name: "Edit project" });
  assert.equal(await edit.getByRole("textbox", { name: "Name", exact: true }).inputValue(), "Commerce API");
  await saveScreenshot(page, `edit-project-${name}`);
  await activate(edit.getByRole("button", { name: "Cancel", exact: true }));
  assert.ok(await projectActions.evaluate((element) => element === document.activeElement));

  if (!touch && colorScheme === "light") {
    await button("New project").click();
    const create = page.getByRole("dialog", { name: "Create project" });
    await create.getByRole("textbox", { name: "Name", exact: true }).fill("Browser fixture project");
    await create.getByRole("button", { name: "Create project", exact: true }).click();
    const newProject = button("Open Browser fixture project");
    await newProject.waitFor();
    await newProject.press("F2");
    const name = page.getByRole("textbox", { name: "Rename project", exact: true });
    await name.fill("Renamed fixture project");
    await name.press("Enter");
    const renamed = button("Open Renamed fixture project");
    await renamed.waitFor();
    await button("Actions for Renamed fixture project").click();
    await action("Edit project").click();
    await edit.getByRole("textbox", { name: "Description", exact: true }).fill("Edited by the Chromium fixture.");
    await edit.getByRole("button", { name: "Save project", exact: true }).click();
    await projects.getByText("Edited by the Chromium fixture.", { exact: true }).waitFor();
    await renamed.press("Delete");
    const removal = page.getByRole("dialog", { name: "Delete project?" });
    await removal.getByRole("button", { name: "Delete project", exact: true }).click();
    await renamed.waitFor({ state: "detached" });
    console.log("PASS fixture project creation, inline rename, edit and confirmed deletion");
  }

  const theme = page.getByRole("button", { name: /^Theme:/ });
  await activate(theme);
  const explicit = colorScheme === "dark" ? "Light" : "Dark";
  await activate(page.getByRole("menuitemradio", { name: explicit, exact: true }));
  assert.equal(await page.locator("html").getAttribute("data-theme"), explicit.toLowerCase());
  await activate(theme);
  await activate(page.getByRole("menuitemradio", { name: "System", exact: true }));
  assert.equal(await page.locator("html").getAttribute("data-theme"), null);

  await activate(button("Open Commerce API"));
  await page.getByRole("tab", { name: "POST Register user", exact: true }).waitFor();
  if (touch) await activate(button("Show Explorer"));
  const folder = button("Authentication");
  await folder.waitFor();
  if (!touch) {
    await button("New folder").click();
    const folderName = page.getByRole("textbox", { name: "Folder name", exact: true });
    await folderName.waitFor();
    await page.getByRole("button", { name: "Cancel naming", exact: true }).click();
    await folderName.waitFor({ state: "detached" });
    console.log("PASS inline folder naming can be canceled from its visible control");

    await folder.click({ button: "right" });
    await action("Move to…").waitFor();
    await menuBounds();
    await saveScreenshot(page, `explorer-menu-${name}`);
    await page.keyboard.press("Escape");

    const request = button("POST Register user");
    const products = button("Products");
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await request.dispatchEvent("dragstart", { dataTransfer: transfer });
    await products.dispatchEvent("dragover", { dataTransfer: transfer });
    const dropTarget = page.locator(".dp-tree-row[data-drop-target='true']");
    assert.equal(await dropTarget.getByRole("button", { name: "Products", exact: true }).count(), 1);
    assert.equal(await folder.getAttribute("aria-pressed"), "true");
    await saveScreenshot(page, `explorer-drag-target-${name}`);
    await request.dispatchEvent("dragend", { dataTransfer: transfer });
    await transfer.dispose();
    assert.equal(await dropTarget.count(), 0);

    await request.click({ button: "right" });
    await action("Move to…").click();
    const move = page.getByRole("dialog", { name: "Move resources" });
    await move.getByRole("button", { name: "Destination folder: Project root" }).click();
    await menuBounds();
    await page.getByRole("menuitemradio", { name: "Products", exact: true }).click();
    await move.getByRole("button", { name: "Destination folder: Products" }).waitFor();
    await saveScreenshot(page, `move-resources-${name}`);
    await move.getByRole("button", { name: "Cancel", exact: true }).click();
    await folder.click({ button: "right" });
    await page.keyboard.press("Escape");
  }
  const disclosure = button("Collapse Authentication");
  await activate(disclosure);
  assert.equal(await folder.getAttribute("aria-pressed"), touch ? "false" : "true");
  await activate(button("Expand Authentication"));
  await saveScreenshot(page, `explorer-${name}`);
  if (!touch) {
    const divider = page.getByRole("separator", { name: "Resize explorer" });
    const originalWidth = await divider.getAttribute("aria-valuenow");
    await divider.press("ArrowRight");
    assert.ok(Number(await divider.getAttribute("aria-valuenow")) > Number(originalWidth));
    await divider.press("Enter");
    assert.equal(await divider.getAttribute("aria-valuenow"), originalWidth);
    await page.keyboard.press("Control+k");
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Find requests");
  }
  const explorerActions = button("Explorer more actions");
  await activate(explorerActions);
  await activate(action("Collapse all folders"));
  await button("Expand Authentication").waitFor();
  await activate(explorerActions);
  await activate(action("Expand all folders"));
  await button("Collapse Authentication").waitFor();

  if (!touch) {
    await button("New request").click();
    await page.getByRole("textbox", { name: "Request URL" }).fill("https://example.test/temporary");
    await page.getByRole("button", { name: /^Close Untitled request/ }).click();
    const dirtyTab = page.getByRole("dialog");
    await dirtyTab.getByRole("button", { name: "Don't Save", exact: true }).waitFor();
    await saveScreenshot(page, `dirty-tab-${name}`);
    await dirtyTab.getByRole("button", { name: "Don't Save", exact: true }).click();
  }

  await activate(page.getByRole("button", { name: /^Workspace:/ }));
  await activate(page.getByRole("menuitemradio", { name: "Personal workspace (private)", exact: true }));
  await button("Open API Scratchpad").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("workspace"), "personal");
  await activate(manage);
  await page.getByText("Choose a team workspace", { exact: true }).waitFor();
  await page.goto(`${base}?surface=workbench&view=projects&role=viewer`);
  await button("Open Commerce API").waitFor();
  assert.equal(await button("New project").count(), 0);
  await activate(projectActions);
  assert.equal(await action("Delete project").count(), 0);
  assert.ok(await action("Open project").isVisible());
  console.log(`PASS shell, dialogs, theme, Explorer and role checks · ${name}`);
}

const metrics = {};
const presentation = {};
async function inspectPresentation(page, base, surface, size, colorScheme) {
  const sample = {};
  const button = (name) => page.getByRole("button", { name, exact: true });
  const menu = (name) => page.getByRole("menu", { name, exact: true });
  async function inspect(name, locator) {
    sample[name] = await locator.evaluate((element) => {
      const style = getComputedStyle(element);
      const { x, y, width, height } = element.getBoundingClientRect();
      return {
        tag: element.localName, classes: element.className,
        children: [...element.children].map((child) => [child.localName, child.getAttribute("class"), child.getAttribute("role")]),
        geometry: { x, y, width, height },
        style: Object.fromEntries(["display", "minHeight", "width", "height", "padding", "border", "borderTopColor", "borderBottomColor",
          "borderRadius", "backgroundColor", "color", "fontFamily", "fontSize", "fontWeight", "lineHeight", "gap", "gridTemplateColumns",
          "gridTemplateRows", "overflow", "outline", "opacity", "boxShadow"].map((property) => [property, style[property]])),
      };
    });
  }
  await page.goto(`${base}?surface=${surface}&view=projects`);
  await page.mouse.move(0, 0);
  const project = page.getByRole("button", { name: /^(Actions for|Manage) Commerce API$/ });
  await project.waitFor();
  await inspect("projects header", page.locator(".dp-page .dp-page-heading").filter({ has: page.getByRole("heading", { name: "Projects", exact: true }) }));
  await inspect("avatar trigger", page.locator('.dp-header-actions .dp-account-menu, .dp-header-actions summary[aria-label="Account"]'));
  await page.getByRole("button", { name: /^Theme:/ }).click();
  await inspect("theme menu", menu("Theme"));
  await inspect("theme option", menu("Theme").getByRole("menuitemradio", { name: "System" }));
  await page.keyboard.press("Escape");
  await project.click();
  const projectMenu = menu(await project.getAttribute("aria-label"));
  await inspect("project menu", projectMenu);
  const openProject = projectMenu.getByRole("menuitem", { name: "Open project" });
  if (await openProject.count()) await inspect("project action", openProject);

  await page.goto(`${base}?surface=${surface}&view=request`);
  await page.mouse.move(0, 0);
  await page.getByRole("tab", { name: "POST Register user" }).waitFor();
  if (size === "touch") await page.getByRole("button", { name: /^Show explorer$/i }).tap();
  await inspect("explorer header", page.locator(".dp-explorer-head"));
  const activeRequest = page.locator(".dp-tree-request:has(button[aria-current])");
  await inspect("active request row", activeRequest);
  await inspect("active request label", activeRequest.locator(".dp-tree-resource"));
  const method = activeRequest.locator(".studio-method");
  if (stage === "after" || await method.count()) await inspect("active request method", method);
  await inspect("project tree label", page.locator(".dp-tree-project .dp-tree-resource"));
  await inspect("active request actions", page.getByRole("button", { name: "Actions for Register user" }));
  const folderActions = button("Actions for Authentication");
  if (size === "desktop") await folderActions.hover();
  await inspect("folder row", page.locator(".dp-tree-folder").filter({ has: folderActions }));
  await inspect("folder label", page.locator(".dp-tree-folder .dp-tree-resource").filter({ hasText: "Authentication" }));
  await folderActions.click();
  const folderMenu = menu("Actions for Authentication");
  await inspect("folder menu", folderMenu);
  await inspect("folder action", folderMenu.getByRole("menuitem", { name: "New request", exact: true }));
  if (size === "desktop") {
    await folderMenu.getByRole("menuitem", { name: "Rename folder", exact: true }).hover();
    await inspect("folder action hover", folderMenu.getByRole("menuitem", { name: "Rename folder", exact: true }));
  }

  await page.keyboard.press("Escape");
  await page.goto(`${base}?surface=${surface}&view=request`);
  await page.getByRole("tab", { name: "POST Register user" }).waitFor();
  if (surface === "workbench") {
    await page.waitForFunction(() => {
      const environment = document.querySelector(".dp-environment-choice");
      const send = document.querySelector("#dp-send");
      return environment instanceof HTMLButtonElement && !environment.disabled && send?.getAttribute("aria-disabled") !== "true";
    });
    await page.locator("#dp-send").click();
    await page.getByText("HTTP 201", { exact: false }).waitFor();
  }
  const request = page.locator(".dp-request-header");
  await inspect("request header", request);
  await inspect("request context", request.locator(".dp-context"));
  await inspect("request title", request.locator(".dp-request-title"));
  await inspect("environment selector", request.locator(".dp-environment-choice"));
  await inspect("save control", request.locator(".dp-save"));
  await inspect("request options", request.getByRole("button", { name: "Request options" }));
  await inspect("request toolbar", request.locator(".dp-execute"));
  await inspect("method selector", request.locator(".dp-method"));
  await inspect("url input", request.getByRole("textbox", { name: "Request URL" }));
  await inspect("send control", request.locator("#dp-send"));
  await inspect("editor navigation", page.locator(".dp-editor-nav"));
  await inspect("request configuration tabs", page.locator(".dp-request-tabs"));
  await inspect("request configuration panel", page.locator(".dp-config-content"));
  const requestTabs = page.locator(".dp-request-tabs [role='tab']");
  for (const tabName of ["Headers", "Params", "Path", "Body", "Auth"]) {
    const tab = requestTabs.filter({ hasText: new RegExp(`^${tabName}`) });
    await tab.click();
    await inspect(`request ${tabName.toLowerCase()} tab`, tab);
    if (tabName === "Headers") {
      await inspect("request header table", page.locator(".dp-config-content .dp-pair-editor:visible .dp-table"));
      await inspect("request header input", page.getByRole("textbox", { name: "Header 1 name", exact: true }));
    }
    if (tabName === "Body") {
      const format = page.locator(".dp-format-line button");
      await inspect("body format selector", format);
      await format.click();
      await inspect("body format menu", menu("Body format"));
      await inspect("body format JSON option", menu("Body format").getByRole("menuitemradio", { name: "JSON" }));
      if (surface === "workbench") {
        const unsupported = menu("Body format").locator("button[aria-disabled='true']");
        assert.ok((await unsupported.innerText()).startsWith("Raw text"));
        await inspect("body format unavailable option", unsupported);
      }
      await page.keyboard.press("Escape");
      const editor = page.locator(".dp-json-request .cm-editor");
      await inspect("request JSON editor", page.locator(".dp-json-request"));
      await inspect("request CodeMirror surface", editor);
      await inspect("request editor gutter", editor.locator(".cm-gutters"));
      await inspect("request line numbers", editor.locator(".cm-lineNumbers"));
      await inspect("request editor content", editor.locator(".cm-content"));
      await editor.locator(".cm-content").click({ position: { x: 75, y: 35 } });
      await inspect("request active line", editor.locator(".cm-activeLine").first());
      assert.ok(await editor.locator(".dp-indent-guides").count() > 0, "JSON indentation guides are missing");
      await inspect("request indentation guide", editor.locator(".dp-indent-guides").first());
    }
    if (tabName === "Params") await inspect("request parameter panel", page.locator(".dp-config-content .dp-pair-editor:visible"));
    if (tabName === "Path") await inspect("request path panel", page.locator(".dp-config-content .dp-config-form:visible"));
    if (tabName === "Auth") {
      const authPanel = page.locator(".dp-config-content .dp-config-form:visible");
      const authSelector = authPanel.getByRole("button", { name: "Authentication type" });
      await inspect("request authentication panel", authPanel);
      await inspect("request authentication selector", authSelector);
      await authSelector.click();
      await inspect("authentication type menu", menu("Authentication type"));
      if (surface === "workbench") {
        await menu("Authentication type").getByRole("menuitemradio", { name: "Bearer token" }).click();
        const token = authPanel.getByRole("textbox", { name: "Bearer token" });
        assert.equal(await token.getAttribute("type"), "password", "Bearer credentials must remain masked while editing");
        await token.fill("sensitive-workbench-fixture");
        assert.equal(await token.inputValue(), "sensitive-workbench-fixture");
        await authSelector.click();
        await menu("Authentication type").getByRole("menuitemradio", { name: "No authentication" }).click();
        await page.locator("#dp-send").click();
        await page.getByText("HTTP 201", { exact: false }).waitFor();
      } else await page.keyboard.press("Escape");
    }
  }
  await inspect("response panel", page.locator(".dp-response-panel"));
  await inspect("response framing", page.locator(".dp-response-top"));
  await inspect("response title", page.locator(".dp-response-title"));
  await inspect("response metadata", page.locator(".dp-response-meta"));
  await inspect("response navigation", page.locator(".dp-response-tabs"));
  await inspect("response viewer toolbar", page.locator(".dp-viewer-bar"));
  await inspect("response code", page.locator(".dp-numbered .studio-code"));
  await page.getByRole("button", { name: "Response tools" }).click();
  await menu("Response tools").getByRole("menuitem", { name: "Open utility panel" }).click();
  const utility = page.locator(".dp-utility");
  await utility.waitFor();
  assert.ok(await utility.evaluate((element) => element.parentElement?.matches(".dp-editor") && !element.closest(".dp-active-editor")),
    "The utility panel must remain a sibling of the active request editor");
  await inspect("utility panel", utility);
  await inspect("utility panel header", utility.locator(".dp-utility-head"));
  await utility.getByRole("tab", { name: "Variables" }).click();
  await inspect("utility variable row", utility.locator(".dp-utility-content > p"));
  await inspect("utility panel variables state", utility);
  sample["utility ancestors"] = await utility.evaluate((element) => {
    const result = [];
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      const { y, height } = node.getBoundingClientRect();
      result.push({ classes: typeof node.className === "string" ? node.className : node.localName, y, height,
        display: style.display, flex: style.flex, minHeight: style.minHeight, overflow: style.overflow, scrollTop: node.scrollTop,
        children: [...node.children].map((child) => {
          const childStyle = getComputedStyle(child);
          const bounds = child.getBoundingClientRect();
          return { classes: typeof child.className === "string" ? child.className : child.localName,
            hidden: child instanceof HTMLElement ? child.hidden : false, y: bounds.y, height: bounds.height,
            display: childStyle.display, flex: childStyle.flex };
        }) });
      if (node.matches(".dp-shell")) break;
    }
    return result;
  });
  if (surface === "workbench") {
    assert.ok((await utility.innerText()).includes("baseUrl"));
    assert.ok((await utility.innerText()).includes("127.0.0.1:4000"));
    assert.ok(!(await utility.innerText()).includes("secret-value"), "The utility panel exposed a secret value");
  }
  await inspect("utility variables", utility.locator(".dp-utility-content"));
  await saveScreenshot(page, `request-utility-${surface}-${size}-${colorScheme}`);
  await utility.getByRole("button", { name: "Close utility panel" }).click();
  return sample;
}

let browser;
try {
  await mkdir(destination, { recursive: true });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true, executablePath: process.env.STUDIO_CHROMIUM });
  for (const [size, viewport] of [["desktop", { width: 1366, height: 768 }], ["touch", { width: 390, height: 844 }]]) {
    for (const colorScheme of ["light", "dark"]) {
      const page = await browser.newPage({ viewport, colorScheme, hasTouch: size === "touch", reducedMotion: "reduce" });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", (error) => { errors.push(error.message); console.error(error.message); });
      for (const surface of ["preview", "workbench", "legacy"]) {
        for (const view of surface === "legacy" ? ["projects"] : ["projects", "request"]) {
          const name = `${surface}-${view}-${size}-${colorScheme}`;
          console.log(name);
          await page.goto(`${base}?surface=${surface}&view=${view}`);
          if (view === "projects") await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
          else await page.getByRole("tab", { name: "POST Register user" }).waitFor();
          if (surface !== "legacy" && view === "projects") await page.getByText("Customer accounts, product catalog, orders and payments.", { exact: true }).waitFor();
          if (surface === "legacy") await page.getByRole("button", { name: "Open Commerce API" }).waitFor();
          const screenshot = await saveScreenshot(page, name);
          if (stage === "after" && surface !== "workbench") {
            await page.goto(`${base}?surface=${surface}&view=${view}&mixed`);
            if (view === "projects") await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
            else await page.getByRole("tab", { name: "POST Register user" }).waitFor();
            if (surface === "preview" && view === "projects") await page.getByText("Customer accounts, product catalog, orders and payments.", { exact: true }).waitFor();
            if (surface === "legacy") await page.getByRole("button", { name: "Open Commerce API" }).waitFor();
            assert.ok(screenshot.equals(await saveScreenshot(page, `${name}-with-workbench-css`)), `${name} changed when Workbench CSS was loaded`);
          }
          metrics[name] = await page.evaluate(() => Object.fromEntries([
            ".dp-header", ".dp-rail", ".dp-help", ".dp-explorer-wrap", ".dp-editor-top", ".dp-footer", ".dp-page-heading", ".dp-project-row",
          ].flatMap((selector) => {
            const element = document.querySelector(selector);
            if (!element?.getClientRects().length) return [];
            const { x, y, width, height } = element.getBoundingClientRect();
            const { backgroundColor, fontSize, borderBottomColor } = getComputedStyle(element);
            return [[selector, { x, y, width, height, backgroundColor, fontSize, borderBottomColor }]];
          })));
        }
      }
      for (const surface of ["preview", "workbench"]) {
        presentation[`${surface}-${size}-${colorScheme}`] = await inspectPresentation(page, base, surface, size, colorScheme);
      }
      if (stage === "after") {
        const approved = presentation[`preview-${size}-${colorScheme}`];
        const actual = presentation[`workbench-${size}-${colorScheme}`];
        for (const name of ["projects header", "avatar trigger", "theme option", "project action", "explorer header", "active request actions", "folder action", "folder action hover"]) {
          if (approved[name]) {
            const approvedStyle = without(approved[name], ["geometry"]);
            const actualStyle = without(actual[name], ["geometry"]);
            assert.deepEqual(actualStyle, approvedStyle, `${name} presentation differs at ${size}-${colorScheme}`);
          }
        }
        for (const name of ["theme menu", "project menu", "folder menu"]) {
          for (const [property, value] of Object.entries(approved[name].style)) {
            if (property !== "height") assert.equal(actual[name].style[property], value, `${name} ${property} differs at ${size}-${colorScheme}`);
          }
        }
        for (const name of ["active request row", "active request label", "active request method", "project tree label"]) {
          assert.equal(actual[name].tag, approved[name].tag, `${name} element differs at ${size}-${colorScheme}`);
          assert.deepEqual(actual[name].style, approved[name].style, `${name} styles differ at ${size}-${colorScheme}`);
        }
        for (const name of ["request configuration panel", "request configuration tabs", "request body tab", "body format selector",
          "request JSON editor", "request CodeMirror surface", "request editor gutter", "request active line", "request indentation guide",
          "response panel", "response navigation", "response viewer toolbar", "response code", "utility panel", "utility panel header", "utility variables",
          "utility panel variables state"]) {
          assert.equal(actual[name].tag, approved[name].tag, `${name} element differs at ${size}-${colorScheme}`);
          assert.equal(actual[name].classes, approved[name].classes, `${name} classes differ at ${size}-${colorScheme}`);
          if (size === "touch" && ["utility variables", "utility panel variables state"].includes(name)) {
            const approvedStyle = without(approved[name].style, ["height"]);
            const actualStyle = without(actual[name].style, ["height"]);
            assert.deepEqual(actualStyle, approvedStyle, `${name} computed styles differ at ${size}-${colorScheme}`);
          } else assert.deepEqual(actual[name].style, approved[name].style, `${name} computed styles differ at ${size}-${colorScheme}`);
        }
        for (const name of ["request title", "request header input", "request authentication panel", "request authentication selector",
          "response title", "response metadata"]) {
          assert.equal(actual[name].tag, approved[name].tag, `${name} element differs at ${size}-${colorScheme}`);
          assert.equal(actual[name].classes, approved[name].classes, `${name} classes differ at ${size}-${colorScheme}`);
          const approvedStyle = without(approved[name].style, ["width", "height", "gridTemplateRows"]);
          const actualStyle = without(actual[name].style, ["width", "height", "gridTemplateRows"]);
          assert.deepEqual(actualStyle, approvedStyle, `${name} computed styles differ at ${size}-${colorScheme}`);
        }
        for (const name of ["request configuration panel", "request configuration tabs", "request JSON editor", "response panel", "response navigation",
          "response viewer toolbar", "response code", "utility panel", "utility panel header", "utility variables", "utility panel variables state"]) {
          if (size === "touch" && ["utility variables", "utility panel variables state"].includes(name)) {
            const approvedGeometry = without(approved[name].geometry, ["y", "height"]);
            const actualGeometry = without(actual[name].geometry, ["y", "height"]);
            assert.deepEqual(actualGeometry, approvedGeometry, `${name} geometry differs at ${size}-${colorScheme}`);
          } else assert.deepEqual(actual[name].geometry, approved[name].geometry, `${name} geometry differs at ${size}-${colorScheme}`);
        }
        assert.ok(!actual["response title"].children.some(([, className]) => className === "dp-preview-chip"),
          "The real response must not inherit the preview-only simulated badge");
      }
      if (stage === "after") await verifyShell(page, base, size, colorScheme);
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
  if (stage === "after") {
    for (const [name, actual] of Object.entries(metrics)) {
      if (!name.startsWith("workbench-")) continue;
      const approved = metrics[name.replace("workbench-", "preview-")];
      for (const selector of [".dp-header", ".dp-rail", ".dp-help", ".dp-explorer-wrap", ".dp-editor-top", ".dp-footer"]) {
        assert.deepEqual(actual[selector], approved[selector], `${name} differs from the preview for ${selector}`);
      }
    }
  }
  await writeFile(join(destination, "geometry.json"), JSON.stringify(metrics, null, 2));
  await writeFile(join(destination, "presentation.json"), JSON.stringify(presentation, null, 2));
  console.log(`Captured ${Object.keys(metrics).length} Chromium states in ${destination}`);
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
