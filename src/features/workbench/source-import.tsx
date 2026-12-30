/** Purpose: Guides source selection, static analysis, review and explicit native imports. */

import { useEffect, useRef, useState } from "react";
import { FileCode2 } from "lucide-react";
import { allowedSource, frameworks, languages, sourceLimits, type Scan, type Source } from "@/engine/discovery/source";
import { Button, Dropdown, Notice, LoadingState, MethodTag } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import { fingerprint, identity, reviewOf, suggestedCases, type Review, type SourceChange } from "@/features/workspace/source-review";
import { RequestJsonEditor } from "./request-code-editor";
import { AssistantAction } from "./assistant-entry";
import { ContractButton } from "./contract-entry";
import { SearchField, Blank } from "./controls";
import { GithubSource } from "./github-source";
import { SourceReview } from "./source-review";

type Choice = { id: string; name: string };
type Result = Scan & { changes: SourceChange[]; sources: string[]; existing: { name: string; method: string; url: string }[] };
type Saved = { id: string; name: string; suite?: string };
const options = (items: readonly string[], first: string) => [{ value: "", label: first }, ...items.map((value) => ({ value, label: value }))];
const extension = (lang: string, framework: string, code: string) => framework === "Next.js" ? "app/api/route.ts" :
  "source." + (["py", "java", "cs", "php", "go"][languages.indexOf(lang as typeof languages[number]) - 1] ??
  (["FastAPI", "Flask", "Django"].includes(framework) ? "py" : framework === "Spring Boot" ? "java" :
    framework === "ASP.NET Core" ? "cs" : framework === "Laravel" ? "php" : framework === "Gin" ? "go" :
      /fastapi|flask|django|@(?:app|router)\.\w+\(.*\n\s*(?:async )?def /.test(code) ? "py" :
      /@RestController|@RequestMapping/.test(code) ? "java" : /Map(?:Get|Post|Put|Patch|Delete)|\[Http/.test(code) ? "cs" :
      /Route::/.test(code) ? "php" : /gin-gonic|gin\.Context/.test(code) ? "go" : "ts"));

export function SourceImport({ workspaceId, projectId, projects, readOnly, github, saved, refresh }: {
  workspaceId: string; projectId: string; projects: (Choice & { folders: Choice[] })[]; readOnly: boolean; github: boolean;
  saved: (id: string, target: string, tests: boolean) => void; refresh: () => void;
}) {
  const [mode, setMode] = useState(github ? "GitHub" : "Paste Code");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Source[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState("");
  const [source, setSource] = useState("Source import");
  const [revision, setRevision] = useState("");
  const [language, setLanguage] = useState("");
  const [framework, setFramework] = useState("");
  const [target, setTarget] = useState(projectId);
  const [folder, setFolder] = useState("");
  const [base, setBase] = useState("{{baseUrl}}");
  const [result, setResult] = useState<Result>();
  const [reviews, setReviews] = useState<Record<number, Review>>({});
  const [chosen, setChosen] = useState<number[]>([]);
  const [inspect, setInspect] = useState<number>();
  const [search, setSearch] = useState("");
  const [method, setMethod] = useState("");
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [imported, setImported] = useState<Saved[]>([]);
  const control = useRef<AbortController>(null);
  useEffect(() => () => control.current?.abort(), []);
  const [recorded, setRecorded] = useState<number>();
  function reset() { setResult(undefined); setReviews({}); setChosen([]); setImported([]); setError(""); setRecorded(undefined); }
  function clear() { reset(); setFiles([]); setPreview(""); setSelected([]); setRevision(""); }
  function load(files: Source[], name: string, sha = "") {
    clear(); setFiles(files); setSource(name); setRevision(sha); setSelected(files.map(({ path }) => path)); setPreview(files[0]?.path ?? "");
  }
  async function run(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (control.current || readOnly) return;
    const controller = new AbortController();
    control.current = controller; setBusy(label); setError("");
    try { await task(controller.signal); }
    catch (cause) { setError(controller.signal.aborted ? "Operation cancelled." : cause instanceof Error ? cause.message : "Could not process this source."); }
    finally { control.current = null; setBusy(""); }
  }
  function request<T>(body: object, signal: AbortSignal) {
    return teamRequest<T>("source", "POST", { projectId: target, ...body }, signal, workspaceId);
  }
  async function upload(input: File[], signal: AbortSignal) {
    if (input.length === 1 && input[0].name.toLowerCase().endsWith(".zip")) {
      if (input[0].size > 2 * 1024 * 1024) throw new Error("Choose a ZIP up to 2 MiB.");
      const bytes = new Uint8Array(await input[0].arrayBuffer());
      let raw = "";
      for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
      signal.throwIfAborted();
      const { files } = await request<{ files: Source[] }>({ action: "archive", archive: btoa(raw) }, signal);
      load(files, input[0].name.slice(0, 100));
      return;
    }
    if (input.length > sourceLimits.files || input.some((file) => !allowedSource(file.name) || file.size > sourceLimits.file) ||
      input.reduce((sum, file) => sum + file.size, 0) > sourceLimits.bytes) throw new Error("Choose up to 40 supported files, 128 KiB each and 1 MiB total.");
    const sources = [];
    for (const file of input) {
      signal.throwIfAborted();
      sources.push({ path: file.name, text: new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()) });
    }
    signal.throwIfAborted();
    load(sources, source);
  }
  const input = mode === "Paste Code" ? [{ path: extension(language, framework, text), text }] : files.filter(({ path }) => selected.includes(path));
  const analysis = { files: input, source, language, framework, revision };
  const rows = result?.endpoints.map((endpoint, index) => ({ endpoint, index, change: result.changes[index] })) ?? [];
  const visible = rows.filter(({ endpoint, change }) => (!method || endpoint.method === method) && (!filter || endpoint.framework === filter)
    && (!status || change.status === status || status === "Unresolved" && endpoint.unresolved.length > 0)
    && identity(endpoint).toLowerCase().includes(search.trim().toLowerCase()));
  const duplicate = (review: Review) => !!result?.existing.some((row) => row.name.toLowerCase() === review.name.trim().toLowerCase() ||
    row.method === review.endpoint.method && row.url === base.replace(/\/+$/, "") + review.path) ||
    result?.changes.some((change) => change.key === identity(review.endpoint) && !!change.request) === true;
  const ready = chosen.length > 0 && chosen.every((id) => reviews[id] && (!duplicate(reviews[id]) || reviews[id].copy));
  const destination = projects.find(({ id }) => id === target);
  const disabled = !!busy || readOnly;
  return <section className="dp-source-page" aria-label="Source discovery">
    <div className="dp-pane-toolbar">
      {["Paste Code", "Upload Files/ZIP", "GitHub"].map((label) => <Button key={label} variant="quiet" aria-pressed={mode === label} disabled={disabled}
        onClick={() => { setMode(label); clear(); setSource("Source import"); }}>{label}</Button>)}
      <Dropdown label="Language" disabled={disabled} value={language} options={options(languages, "Auto language")} onChange={(v) => { setLanguage(v); reset(); }} />
      <Dropdown label="Framework" disabled={disabled} value={framework} options={options(frameworks, "Auto framework")} onChange={(v) => { setFramework(v); reset(); }} />
    </div>
    {readOnly && <Notice>Editor access is required to import source.</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {busy && <div className="dp-pane-toolbar"><LoadingState>{busy}</LoadingState>{busy !== "Saving requests…" && <Button onClick={() => control.current?.abort()}>Cancel</Button>}</div>}
    <fieldset disabled={disabled} className="dp-source-fields">
      {mode === "Paste Code" && <RequestJsonEditor disabled={disabled} className="dp-source-code" label="Source code" value={text} onChange={(value) => { setText(value); reset(); }} sourceLanguage={[]} validateWhileEditing={false} />}
      {mode === "Upload Files/ZIP" && <label className="dp-field">Source files or ZIP<input type="file" multiple accept=".ts,.tsx,.js,.jsx,.py,.go,.cs,.java,.php,.zip" onChange={(e) => {
        const input = Array.from(e.target.files ?? []); e.target.value = "";
        if (input.length) run("Reading source files…", (signal) => upload(input, signal));
      }} /></label>}
      {mode === "GitHub" && <GithubSource workspaceId={workspaceId} projectId={target} load={load} busy={disabled} run={run} clear={clear} />}
      {mode !== "Paste Code" && files.length > 0 && <div className="dp-source-review">
        <div className="dp-source-list">{files.map(({ path }) => <div key={path} className="dp-pane-toolbar">
          <input type="checkbox" aria-label={"Include " + path} checked={selected.includes(path)} onChange={(e) => {
            setSelected(e.target.checked ? [...selected, path] : selected.filter((p) => p !== path)); reset();
          }} /><button type="button" className="dp-text-button" onClick={() => setPreview(path)}>{path}</button></div>)}</div>
        <pre className="studio-code dp-source-list">{files.find(({ path }) => path === preview)?.text}</pre>
      </div>}
      <div className="dp-pane-toolbar">
        <label className="dp-field">Source name<input className="studio-control" value={source} maxLength={100} onChange={(e) => { setSource(e.target.value); reset(); }} /></label>
        <Dropdown label="Destination project" value={target} options={projects.map(({ id, name }) => ({ value: id, label: name }))} onChange={(value) => { setTarget(value); setFolder(""); reset(); }} />
        <Dropdown label="Destination folder" value={folder} options={[{ value: "", label: "Project root" }, ...(destination?.folders ?? []).map(({ id, name }) => ({ value: id, label: name }))]} onChange={setFolder} />
        <label className="dp-field">Base URL<input className="studio-control" value={base} onChange={(e) => { setBase(e.target.value); setReviews({}); }} /></label>
        <Button variant="primary" disabled={!input.length || !input[0].text.trim() || !source.trim() || !destination} onClick={() => run("Analyzing selected files…", async (signal) => {
          const next = await request<Result>({ action: "analyze", ...analysis }, signal);
          reset(); setResult(next); setSearch(""); setFilter(""); setStatus(""); setMethod("");
        })}>{result ? "Re-analyze Source" : "Analyze Source"}</Button>
      </div>
    </fieldset>
    {result && <>
      {result.sources.length > 0 && <Dropdown label="Compare with an earlier import" value={source} options={result.sources.map((value) => ({ value, label: value }))}
        onChange={(value) => { setSource(value); reset(); }} />}
      <div className="dp-pane-toolbar"><strong>{rows.length} endpoints</strong>
        <SearchField label="Search endpoints" value={search} onChange={setSearch} />
        <Dropdown label="Method" value={method} options={options([...new Set(rows.map(({ endpoint }) => endpoint.method))], "All methods")} onChange={setMethod} />
        <Dropdown label="Framework filter" value={filter} options={options([...new Set(rows.map(({ endpoint }) => endpoint.framework))], "All frameworks")} onChange={setFilter} />
        <Dropdown label="Discovery status" value={status} options={options(["Added", "Modified", "Unchanged", "Unresolved"], "All statuses")} onChange={setStatus} />
        <Button disabled={disabled || !visible.length} onClick={() => setChosen([...new Set([...chosen, ...visible.map(({ index }) => index)])].slice(0, 12))}>Select visible</Button>
        <Button disabled={disabled || !chosen.length} onClick={() => setChosen([])}>Clear selection</Button>
        <Button variant="primary" disabled={disabled || !ready || !!imported.length} onClick={() => run("Saving requests…", async (signal) => {
          const items = chosen.map((index) => {
            const { endpoint, ...review } = reviews[index];
            return { ...review, index, key: identity(endpoint), fingerprint: fingerprint(endpoint), cases: review.tests ? suggestedCases(reviews[index], base) : [] };
          });
          const reply = await request<{ items: Saved[] }>({ action: "save", ...analysis, base, folderId: folder || null, items }, signal);
          setImported(reply.items); refresh();
        })}>Import selected ({chosen.length})</Button>
      </div>
      {result.changes.some((change) => change.request) && <div className="dp-pane-toolbar">
        {target === projectId && <ContractButton />}
        <Button disabled={disabled || recorded !== undefined} onClick={() => run("Recording source comparison…", async (signal) => {
          const reply = await request<{ count: number }>({ action: "record", ...analysis, changes: result.changes }, signal);
          setRecorded(reply.count); refresh();
        })}>Record changes in Coverage</Button>
        <span className="text-secondary">{recorded === undefined ? "Marks changed contracts for review. Missing routes may be outside this selection." : recorded + " requests updated for review."}</span>
      </div>}
      {result.warnings.map((warning, i) => <p key={i} className="text-warning">{warning}</p>)}
      {result.changes.filter((change) => change.status === "Removed" || change.status === "Modified").map((change) => <Notice key={change.key}>
        {change.status === "Removed" ? "Missing from this selection" : change.status} · {change.key} · Previously imported as {change.request}{change.previous && " · " + change.previous.slice(0, 12)}{change.suites.length ? " · Review suites " + change.suites.join(", ") : ""}
      </Notice>)}
      {!visible.length && <Blank icon={<FileCode2 size={18} />} title={rows.length ? "No matching endpoints" : "No static endpoints found"}>Check the selected files, framework and filters.</Blank>}
      {!!visible.length && <div className="dp-table-wrap"><table className="dp-table"><thead><tr><th>Select</th><th>Endpoint</th><th>Framework</th><th>Discovery</th><th>Review</th></tr></thead>
        <tbody>{visible.map(({ endpoint, index, change }) => {
          const review = reviews[index] ?? reviewOf(endpoint);
          return <tr key={index}><td><input type="checkbox" aria-label={"Select " + identity(endpoint)} disabled={disabled || chosen.length >= 12 && !chosen.includes(index)}
            checked={chosen.includes(index)} onChange={(e) => setChosen(e.target.checked ? [...chosen, index] : chosen.filter((id) => id !== index))} /></td>
            <td><MethodTag method={endpoint.method} /> <code>{review.path}</code><small>{endpoint.file}:{endpoint.line}</small></td>
            <td>{endpoint.framework}</td><td>{change.status} · {endpoint.unresolved.length ? "Unresolved" : endpoint.inferred ? "Inferred" : "Static"}
              {duplicate(review) && <small>Matching request · {review.copy ? "Copy approved" : "Review required"}</small>}</td>
            <td><Button disabled={disabled} onClick={() => setInspect(index)}>{reviews[index] ? review.tests ? "Reviewed with tests" : "Reviewed" : "Review"}</Button></td>
          </tr>;
        })}</tbody></table></div>}
      <p className="text-secondary">Review each selected endpoint before importing. Up to 12 per batch. Existing requests and suites are preserved.</p>
      <AssistantAction label="Ask Studio AI about unclear routes" prompt="Explain ambiguous route evidence. Distinguish supported facts from assumptions." projectId={target}
        attachments={() => [{ kind: "source", name: "Selected source excerpt", value: input.map(({ text }) => text).join("\n").slice(0, 6000) }]} />
    </>}
    {imported.map((item) => <div key={item.id} className="dp-pane-toolbar"><strong>{item.name}</strong>
      <Button onClick={() => saved(item.id, target, false)}>Open request</Button>
      <Button onClick={() => saved(item.id, target, true)}>{item.suite ? "Open Tests · suite saved" : "Open Testing"}</Button></div>)}
    {result && inspect !== undefined && <SourceReview value={reviews[inspect] ?? reviewOf(result.endpoints[inspect])} base={base}
      duplicate={duplicate} close={() => setInspect(undefined)}
      change={(value) => { setReviews({ ...reviews, [inspect]: value }); if (!chosen.includes(inspect) && chosen.length < 12) setChosen([...chosen, inspect]); }} />}
  </section>;
}
