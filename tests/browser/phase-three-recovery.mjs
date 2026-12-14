/** Purpose: Compares Phase 3 preview and Workbench tool surfaces with controlled API fixtures in Chromium. */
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
    import { importOperations } from "@/lib/imports/openApiMapping";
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
        case "/api/imports/openapi": {try{const data=JSON.parse(options.body);return Response.json({operations:importOperations(data.source,data.format)});}catch(error){return Response.json({message:error.message},{status:400});}}
        case "/api/playground/tests/generate": {const config=JSON.parse(options.body); return Response.json({tests:[{id:"valid",name:"Accept valid request",request:config.request,assertions:[{type:"status",expected:201}]}]});}
        case "/api/playground/tests/run": {const config=JSON.parse(options.body);return Response.json({results:[{testId:"valid",status:"PASS",durationMs:12,assertionResults:[{type:"status",passed:true,message:"HTTP status matched"}],response:{kind:"response",statusCode:201,headers:[["content-type","application/json"]],durationMs:12,bodyFormat:"json",body:{ok:true}}}],summary:{total:1,passed:1,failed:0,errors:0,durationMs:12}});}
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


let browser;
try {
  await mkdir(destination,{recursive:true});
  await new Promise(done=>server.listen(0,"127.0.0.1",done));
  const base="http://127.0.0.1:"+server.address().port+"/";
  browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM});
  const samples={};
  for(const [size,viewport] of [["desktop",{width:1366,height:900}],["narrow",{width:390,height:844}]])for(const theme of ["light","dark"]){
    if (process.env.STUDIO_PHASE3_FOCUS && process.env.STUDIO_PHASE3_FOCUS !== `${size}-${theme}`) continue;
    for(const surface of ["preview","workbench"]){
      const page=await browser.newPage({viewport,colorScheme:theme,hasTouch:size==="narrow",reducedMotion:"reduce"});
      page.setDefaultTimeout(7000);const errors=[];page.on("pageerror",e=>errors.push(e.message));page.on("dialog",dialog=>dialog.accept());
      await page.goto(base+"?surface="+surface+"&view=request");
      await page.getByRole("tab",{name:"POST Register user"}).waitFor();
      const capture=async(name)=>{
        await page.evaluate(()=>document.fonts.ready);
        await page.screenshot({path:join(destination,surface+"-"+name+"-"+size+"-"+theme+".png"),animations:"disabled"});
        samples[surface+"-"+name+"-"+size+"-"+theme]=await page.evaluate(()=>Object.fromEntries([".dp-workgrid",".dp-workpane",".dp-pane-heading",".dp-pane-body",".dp-table",".dp-step-list",".dp-tab-line",".dp-doc-editor"].map(selector=>{
          const e=[...document.querySelectorAll(selector)].find(e=>e.getClientRects().length);if(!e)return [selector,null];
          const cs=getComputedStyle(e);return [selector,{tag:e.localName,classes:e.className,style:Object.fromEntries(["padding","gap","borderRadius","fontSize","fontFamily","backgroundColor","borderColor"].map(k=>[k,cs[k]]))}];
        })));
      };
      await page.locator(".dp-editor-nav").getByRole("button",{name:"Tests",exact:true}).click();
      await page.getByRole("region",{name:"Test inspector"}).waitFor();await capture("testing");
      if(surface==="preview"){
        await page.getByRole("button",{name:"Generate cases",exact:true}).click();
        await page.getByRole("button",{name:"Accept valid request",exact:true}).waitFor();
        await capture("testing-cases");
      } else {
        await page.getByRole("checkbox",{name:"Include negative cases",exact:true}).uncheck();
        await page.getByRole("checkbox",{name:"Include negative cases",exact:true}).check();
        await page.getByRole("button",{name:"Generate Tests",exact:true}).click();
        await page.getByRole("button",{name:"Inspect",exact:true}).waitFor();
        await capture("testing-cases");
        await page.getByRole("button",{name:"Run All Tests",exact:true}).click();
        await page.getByRole("button",{name:"Inspect",exact:true}).click();
        const evidence = page.getByText("Inspect request and response",{exact:true});
        await evidence.waitFor();
        if (!await evidence.evaluate((summary) => summary.parentElement.open)) await evidence.click();
        await page.getByText("Captured response body",{exact:true}).waitFor();await capture("inspect");
      }
      await page.getByRole("tab",{name:"Response assertions",exact:true}).click();await capture("assertions");
      await page.locator(".dp-editor-nav").getByRole("button",{name:"Regression",exact:true}).click();
      await page.getByRole("region",{name:"Comparison results"}).waitFor();await capture("regression");
      if(surface==="workbench"){
        await page.locator("#dp-send").click();
        await page.getByRole("button",{name:"Capture baseline",exact:true}).click();
        await page.getByText("Trusted baseline captured.",{exact:true}).waitFor();
        await page.getByRole("button",{name:"Run and compare",exact:true}).click();
        await page.getByText("Breaking 0",{exact:false}).waitFor();
        await capture("regression-results");
      }
      await page.locator(".dp-rail").getByRole("button",{name:"Workflows",exact:true}).click();
      await page.getByRole("region",{name:"Workflow inspector"}).waitFor();
      if(surface==="workbench")await page.getByRole("button",{name:"Load Sandbox Example",exact:true}).click();
      await capture("workflow");
      if(surface==="workbench"){
        assert.ok(await page.getByRole("button",{name:"Cancel",exact:true}).isDisabled());
        await page.getByRole("button",{name:"Add step",exact:true}).click();
        await page.getByRole("button",{name:/^Request for new step:/}).click();
        await page.getByRole("menuitemradio",{name:/POST Register user/}).click();
        await page.getByRole("button",{name:"Add to workflow",exact:true}).click();
        await page.getByText("Step 5 of 5",{exact:true}).waitFor();
      }
      await page.getByRole("tab",{name:"Assertions",exact:true}).click();await capture("workflow-assertions");
      await page.getByRole("tab",{name:"Extraction",exact:true}).click();await capture("workflow-extraction");
      await page.locator(".dp-rail").getByRole("button",{name:"Import",exact:true}).click();
      await page.getByRole("region",{name:"Detected API operations"}).waitFor();
      await page.getByRole("button",{name:"Load example",exact:true}).click();
      await page.getByRole("button",{name:"Validate and detect",exact:true}).click();
      await page.locator(".dp-import-table tbody tr").first().waitFor();await capture("import");
      if(surface==="workbench"){
        assert.ok(await page.getByRole("button",{name:/Review import/}).isDisabled());
        assert.ok(await page.getByRole("button",{name:"Use endpoint",exact:false}).isEnabled());
      }
      assert.deepEqual(errors,[]);await page.close();console.log("PASS",surface,size,theme);
    }
    for(const screen of ["testing","testing-cases","assertions","regression","workflow","workflow-assertions","workflow-extraction","import"]){
      const approved=samples["preview-"+screen+"-"+size+"-"+theme],actual=samples["workbench-"+screen+"-"+size+"-"+theme];
      for(const selector of [".dp-workpane",".dp-pane-heading",".dp-table",".dp-step-list",".dp-tab-line"]){
        if(approved[selector]&&actual[selector])assert.deepEqual(actual[selector].style,approved[selector].style,screen+" "+selector+" CSS differs");
      }
    }
  }
  await writeFile(join(destination,"presentation.json"),JSON.stringify(samples,null,2));
  console.log("Phase 3 captures:",destination);
}finally{await browser?.close();await new Promise(done=>server.close(done));}

