/** Purpose: Reviews, edits and explicitly adopts AI test proposals inside Workbench Testing. */

import { MessageSquare } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Extension } from "@codemirror/state";
import { yaml } from "@codemirror/lang-yaml";
import { aiCategories, aiDefaults, aiLanguages, aiSources, maxAiCases, maxAiSourceBytes, type AiDraftResult, type AiSource } from "@/ai/test-draft";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import { Button, LoadingState, Notice, StatusBadge } from "@/features/playground/workspace-controls";
import { CodeViewer, JsonEditor, parseJson } from "@/features/playground/workspace-code";
import { teamRequest } from "@/features/workspace/team-client";
import { useSharing, type Sharing } from "./ai-disclosure";
import { Blank, Dialog } from "./controls";

type Choice = { id: string; name: string; updatedAt: string };
type Catalog = { settings: Sharing; drafts: AiDraftResult[]; requests: Choice[]; suites: Choice[]; folders: { id: string; name: string }[] };
type SaveMode = "new" | "append" | "replace";
const sourceName: Record<AiSource, string> = { request: "Current request", response: "Current request and captured response", saved: "Saved requests",
  source: "API source code", openapi: "OpenAPI JSON or YAML", schema: "JSON Schema", description: "API description", curl: "cURL command" };
const errorText = (error: unknown) => error instanceof Error ? error.message : "The AI operation could not be completed.";
const yamlLanguage = yaml();
const plainLanguage: Extension = [];

export function AiTesting({ workspaceId, projectId, readOnly, buildRequest, requestId, requestKey, response, onSuite, onImported }: {
  workspaceId: string; projectId: string; readOnly?: boolean; buildRequest?: () => HttpRequest; requestId?: string; requestKey?: string;
  response?: { statusCode: number; body: JsonValue }; onSuite?: (suite: unknown) => void; onImported?: () => void;
}) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [retry, setRetry] = useState(0);
  const [source, setSource] = useState<AiSource>(buildRequest ? "request" : "source");
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [language, setLanguage] = useState<(typeof aiLanguages)[number]>("Auto");
  const [base, setBase] = useState("");
  const [folder, setFolder] = useState("");
  const [instructions, setInstructions] = useState("");
  const [categories, setCategories] = useState<string[]>(aiDefaults);
  const [limit, setLimit] = useState(8);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const { consent, disclosure } = useSharing(catalog?.settings, "tests:" + source);
  const [pending, setPending] = useState<"generate" | "save">();
  const control = useRef<AbortController>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const [draft, setDraft] = useState<AiDraftResult>();
  const [generatedFor, setGeneratedFor] = useState<string>();
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedEndpoints, setSelectedEndpoints] = useState<number[]>([]);
  const [inspect, setInspect] = useState("");
  const [edit, setEdit] = useState<string>();
  const [saveMode, setSaveMode] = useState<SaveMode>("new");
  const [suiteName, setSuiteName] = useState("AI-reviewed tests");
  const [suiteId, setSuiteId] = useState("");
  const [confirmWrites, setConfirmWrites] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmStale, setConfirmStale] = useState(false);
  const current = draft?.cases.find(({ test }) => test.id === inspect) ?? draft?.cases[0];
  const selectedTests = draft?.cases.filter(({ test }) => selected.includes(test.id)).map(({ test }) => test) ?? [];
  const risky = selectedTests.some(({ request }) => !["GET", "HEAD", "OPTIONS"].includes(request.method));
  const sourceChanged = Boolean(draft && generatedFor && generatedFor !== requestKey && ["request", "response"].includes(draft.source));

  useEffect(() => {
    const controller = new AbortController();
    teamRequest<Catalog>("ai?" + new URLSearchParams({ project: projectId }), "GET", undefined, controller.signal, workspaceId)
      .then((result) => { if (!controller.signal.aborted) setCatalog(result); })
      .catch((error) => { if (!controller.signal.aborted) setNote({ text: errorText(error), error: true }); });
    return () => controller.abort();
  }, [projectId, retry, workspaceId]);
  useEffect(() => () => control.current?.abort(), []);
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail === projectId) setRetry((value) => value + 1);
    };
    window.addEventListener("studio:ai-review-created", refresh);
    return () => window.removeEventListener("studio:ai-review-created", refresh);
  }, [projectId]);

  function openDraft(value: AiDraftResult, key?: string) {
    setDraft(value); setGeneratedFor(key); setSelected([]); setSelectedEndpoints([]); setInspect(value.cases[0]?.test.id ?? "");
    setConfirmStale(false); setConfirmWrites(false); setConfirmReplace(false);
  }
  async function generate(targeted = false) {
    if (control.current || pending || readOnly || !consent) return;
    const controller = new AbortController();
    control.current = controller;
    setPending("generate");
    setNote(undefined);
    try {
      const request = ["request", "response"].includes(source) || source === "schema" && buildRequest ? buildRequest?.() : undefined;
      const result = await teamRequest<AiDraftResult>("ai", "POST", { action: "generate", projectId, source, request, requestId,
        response: source === "response" && response ? { status: response.statusCode, body: response.body } : undefined,
        requestIds: savedIds, text, filename, language, base, consent,
        limit: targeted ? Math.max(1, selectedTests.length) : limit, categories,
        instructions: targeted ? [instructions, "Regenerate these cases for review:", ...(selectedTests.length ? selectedTests : current ? [current.test] : []).map(({ name }) => name)].join("\n").slice(0, 1500) : instructions,
      }, controller.signal, workspaceId);
      if (!controller.signal.aborted) {
        openDraft(result, requestKey);
        setNote({ text: `${result.cases.length} cases and ${result.endpoints.length} endpoints proposed. Select only the items you have reviewed.` });
        setRetry((value) => value + 1);
      }
    } catch (error) { if (!controller.signal.aborted) setRetry((value) => value + 1); setNote(controller.signal.aborted ? { text: "Generation cancelled." } : { text: errorText(error), error: true }); }
    finally { control.current = null; setPending(undefined); }
  }

  async function save(action: "draft" | "suite" | "requests") {
    if (pending || !draft || readOnly) return;
    setPending("save"); setNote(undefined);
    try {
      const result = await teamRequest<AiDraftResult & { created?: number; suite?: unknown; duplicates?: number }>("ai", "POST", {
        action, projectId, draftId: draft.id, revision: draft.revision, mode: saveMode,
        name: suiteName, suiteId, suiteRevision: catalog?.suites.find(({ id }) => id === suiteId)?.updatedAt,
        cases: action === "draft" ? draft.cases.map(({ test }) => test) : selectedTests,
        endpoints: action === "draft" ? draft.endpoints : draft.endpoints.filter((_, index) => selectedEndpoints.includes(index)), base, folderId: folder || null,
        confirmWrites, confirmReplace, confirmStale,
      }, undefined, workspaceId);
      if (action === "draft") { openDraft(result, generatedFor); setNote({ text: "Reviewed draft saved." }); }
      if (action === "requests") { setNote({ text: `${result.created} requests added to Explorer.` }); onImported?.(); }
      if (action === "suite") {
        setNote({ text: result.duplicates ? `Suite saved. ${result.duplicates} duplicate cases skipped.` : "Suite saved. It can run without AI." });
        onSuite?.(result.suite);
      }
      setRetry((value) => value + 1);
    } catch (error) { setNote({ text: errorText(error), error: true }); }
    finally { setPending(undefined); }
  }

  return <div className="dp-ci-stack dp-ai-testing">
    <div className="dp-aligned-form">
      <label><span>Generation source</span><select className="studio-control" value={source} disabled={Boolean(pending)}
        onChange={(event) => { setSource(event.target.value as AiSource); setText(""); setFilename(""); }}>
        {aiSources.filter((item) => buildRequest || !["request", "response"].includes(item)).map((item) => <option key={item} value={item}>{sourceName[item]}</option>)}
      </select></label>
      {source === "saved" && <label><span>Saved requests (up to 10)</span><select className="studio-control" multiple size={4} value={savedIds}
        onChange={(event) => setSavedIds(Array.from(event.target.selectedOptions, ({ value }) => value).slice(0, 10))}>
        {catalog?.requests.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>}
      {source === "response" && <p role="status">{response ? `HTTP ${response.statusCode} and response shape available.` : "Capture a fresh response for this request first."}</p>}
      {source === "source" && <>
        <label><span>Language</span><select className="studio-control" value={language} onChange={(event) => setLanguage(event.target.value as typeof language)}>
          {aiLanguages.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label><span>Source file</span><input className="studio-control" type="file" accept=".js,.jsx,.ts,.tsx,.py,.java,.cs,.php,.go,.txt,.mjs,.cjs"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            if (file.size > maxAiSourceBytes) { setNote({ text: "Select a source file no larger than 40 KiB.", error: true }); return; }
            setText(await file.text()); setFilename(file.name);
          }} /></label>
      </>}
      {(["source", "description", "openapi"].includes(source) || source === "schema" && !buildRequest) &&
        <label><span>API base URL or variable</span><input className="studio-control" value={base} placeholder="{{baseUrl}}" onChange={(event) => setBase(event.target.value)} /></label>}
      <label><span>Maximum cases</span><input className="studio-control" type="number" min={1} max={maxAiCases} value={limit}
        onChange={(event) => setLimit(Number(event.target.value))} /></label>
    </div>
    {!["request", "response", "saved"].includes(source) && <JsonEditor key={source} label={sourceName[source]} value={text}
      onChange={setText} compact validateWhileEditing={false} sourceLanguage={source === "schema" ? undefined : source === "openapi" ? yamlLanguage : plainLanguage} />}
    <fieldset className="dp-ai-categories"><legend>Categories</legend>
      {aiCategories.map((category) => <label key={category}><input type="checkbox" checked={categories.includes(category)}
        onChange={(event) => setCategories((old) => event.target.checked ? [...old, category] : old.filter((item) => item !== category))} /> {category}</label>)}</fieldset>
    <label className="dp-field">Optional instructions<textarea className="studio-control" rows={2} maxLength={1500} value={instructions}
      onChange={(event) => setInstructions(event.target.value)} /></label>
    {disclosure}
    <div className="dp-ci-actions">
      <Button variant="primary" disabled={readOnly || Boolean(pending) || !consent || !categories.length || source === "response" && !response}
        onClick={() => void generate()}>{pending === "generate" ? "Generating…" : "Generate AI tests"}</Button>
      {pending === "generate" && <Button onClick={() => control.current?.abort()}>Cancel generation</Button>}
      {note?.error && !catalog && <Button onClick={() => setRetry((value) => value + 1)}>Retry loading</Button>}
    </div>
    {pending === "generate" && <LoadingState>Analyzing the selected API context…</LoadingState>}
    {note && <Notice tone={note.error ? "error" : "success"}>{note.text}</Notice>}
    {catalog?.drafts.length ? <label className="dp-field">Generation history<select className="studio-control" value={draft?.id ?? ""} disabled={Boolean(pending)}
      onChange={(event) => { const row = catalog.drafts.find(({ id }) => id === event.target.value); if (row) openDraft(row); }}>
      <option value="">Recover an earlier draft</option>
      {catalog.drafts.map(({ id, source, createdAt }) => <option key={id} value={id}>{sourceName[source]} · {new Date(createdAt).toLocaleString()}</option>)}</select></label> : null}
    {draft ? <>
      <p>{new Date(draft.createdAt).toLocaleString()} · {sourceName[draft.source]}</p>
      {!buildRequest && <p>Save reviewed tests to a suite. Open that suite in Testing to run it.</p>}
      {sourceChanged && <Notice tone="error">The active request changed after this draft was generated. Review the older expectations before saving.</Notice>}
      {draft.warnings.map((warning) => <Notice key={warning}>{warning}</Notice>)}
      {draft.gaps.length > 0 && <details><summary>Estimated coverage gaps</summary><ul>{draft.gaps.map((gap, index) => <li key={index}>{gap}</li>)}</ul></details>}
      {draft.endpoints.length > 0 && <section><h3>Endpoint proposals</h3><div className="dp-ci-table"><table><thead>
        <tr><th>Select</th><th>Method</th><th>Path and label</th><th>Source evidence</th></tr></thead><tbody>
        {draft.endpoints.map((endpoint, index) => <tr key={index}><td><input type="checkbox" aria-label={`Select endpoint ${index + 1}`}
          checked={selectedEndpoints.includes(index)} onChange={(event) => setSelectedEndpoints((old) => event.target.checked ? [...old, index] : old.filter((value) => value !== index))} /></td>
          <td><select className="studio-control" aria-label={`Endpoint ${index + 1} method`} value={endpoint.method} onChange={(event) => {
            const method = event.target.value as typeof endpoint.method;
            setDraft({ ...draft, endpoints: draft.endpoints.map((row, at) => at === index ? { ...row, method } : row) });
          }}>{["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map((item) => <option key={item}>{item}</option>)}</select></td>
          <td>{(["path", "name"] as const).map((field) => <input key={field} className="studio-control" value={endpoint[field]} aria-label={`Endpoint ${index + 1} ${field}`}
            onChange={(event) => setDraft({ ...draft, endpoints: draft.endpoints.map((row, at) => at === index ? { ...row, [field]: event.target.value } : row) })} />)}</td>
          <td>{endpoint.evidence}<small>{endpoint.assumption}</small></td></tr>)}
        </tbody></table></div>
        <div className="dp-ci-actions"><label>Destination <select className="studio-control" value={folder} onChange={(event) => setFolder(event.target.value)}>
          <option value="">Project root</option>{catalog?.folders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label>Endpoint base URL <input className="studio-control" value={base} placeholder="{{baseUrl}}" onChange={(event) => setBase(event.target.value)} /></label>
          <Button disabled={readOnly || Boolean(pending) || !selectedEndpoints.length || !base} onClick={() => void save("requests")}>Create selected requests</Button></div>
      </section>}
      <div className="dp-ci-actions">
        <Button onClick={() => { setConfirmWrites(false); setSelected(draft.cases.map(({ test }) => test.id)); }}>Select all</Button>
        <Button disabled={!selected.length} onClick={() => setSelected([])}>Deselect all</Button>
        <Button disabled={!selected.length} onClick={() => {
          setDraft({ ...draft, cases: draft.cases.filter(({ test }) => !selected.includes(test.id)) }); setSelected([]);
        }}>Remove selected</Button>
        <Button disabled={!consent || Boolean(pending) || !current} onClick={() => void generate(true)}>Regenerate selection</Button>
      </div>
      <div className="dp-ci-table"><table><thead><tr><th>Select</th><th>Test case</th><th>Category</th><th>Review</th></tr></thead><tbody>
        {draft.cases.map((entry) => <tr key={entry.test.id} data-selected={current?.test.id === entry.test.id}>
          <td><input type="checkbox" aria-label={`Approve ${entry.test.name}`} checked={selected.includes(entry.test.id)}
            onChange={(event) => { setConfirmWrites(false); setSelected((old) => event.target.checked ? [...old, entry.test.id] : old.filter((id) => id !== entry.test.id)); }} /></td>
          <td><button className="dp-text-button" type="button" onClick={() => setInspect(entry.test.id)}>{entry.test.name}</button></td>
          <td>{entry.category}</td><td><StatusBadge>{entry.duplicate ? "Duplicate" : selected.includes(entry.test.id) ? "Approved" : entry.review ? "Needs review" : "Proposed"}</StatusBadge></td>
        </tr>)}
      </tbody></table></div>
      {current && <section className="dp-workpane dp-pane-body" aria-label="AI case details">
        <h3>{current.test.name}</h3><p>{current.description}</p><p>{current.expected}</p>{current.assumption && <Notice>{current.assumption}</Notice>}
        <CodeViewer label="Request changes and assertions" json text={JSON.stringify({ request: current.test.request, assertions: current.test.assertions }, null, 2)} />
        <div className="dp-ci-actions"><Button onClick={() => setEdit(JSON.stringify(current.test, null, 2))}>Edit case</Button>
          <Button disabled={draft.cases.length >= maxAiCases} onClick={() => {
            const id = `ai-${crypto.randomUUID()}`;
            setDraft({ ...draft, cases: [...draft.cases, { ...current, duplicate: true, review: true, test: { ...current.test, id, name: current.test.name.slice(0, 94) + " copy" } }] });
            setInspect(id);
          }}>Duplicate case</Button></div>
      </section>}
      <div className="dp-aligned-form">
        <label><span>Save destination</span><select className="studio-control" value={saveMode} onChange={(event) => { setSaveMode(event.target.value as SaveMode); setConfirmReplace(false); }}>
          <option value="new">New suite</option><option value="append">Append to existing suite</option><option value="replace">Replace existing suite tests</option>
        </select></label>
        {saveMode === "new" ? <label><span>Suite name</span><input className="studio-control" value={suiteName} onChange={(event) => setSuiteName(event.target.value)} /></label>
          : <label><span>Existing suite</span><select className="studio-control" value={suiteId} onChange={(event) => { setSuiteId(event.target.value); setConfirmReplace(false); }}>
            <option value="">Choose a suite</option>{catalog?.suites.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>}
      </div>
      {saveMode === "replace" && <label className="dp-check"><input type="checkbox" checked={confirmReplace} onChange={(event) => setConfirmReplace(event.target.checked)} />
        Replace all generated and manual tests in the selected suite with the {selectedTests.length} approved cases above.</label>}
      {risky && <label className="dp-check"><input type="checkbox" checked={confirmWrites} onChange={(event) => setConfirmWrites(event.target.checked)} />
        I reviewed the selected requests that may change target data.</label>}
      {(sourceChanged || draft.refs.length > 0) && <label className="dp-check"><input type="checkbox" checked={confirmStale}
        onChange={(event) => setConfirmStale(event.target.checked)} /> Use this draft even if a saved source changed.</label>}
      <div className="dp-ci-actions"><Button disabled={readOnly || Boolean(pending)} onClick={() => void save("draft")}>Save review draft</Button>
        <Button variant="primary" disabled={readOnly || Boolean(pending) || !selectedTests.length || risky && !confirmWrites ||
          sourceChanged && !confirmStale || saveMode !== "new" && !suiteId || saveMode === "replace" && !confirmReplace}
          onClick={() => void save("suite")}>Save approved cases</Button></div>
    </> : <Blank icon={<MessageSquare size={18} />} title="No generation draft selected">Generate proposals or recover a previous draft.</Blank>}
    {edit !== undefined && current && draft && <Dialog title="Edit proposed case" close={() => setEdit(undefined)} restoreFocus>
      <JsonEditor label="Native request and assertions" value={edit} onChange={setEdit} />
      <Button onClick={() => {
        try {
          const test = parseJson(edit) as typeof current.test;
          if (typeof test?.name !== "string" || !test.request || !Array.isArray(test.assertions)) throw new Error();
          setDraft({ ...draft, cases: draft.cases.map((entry) => entry.test.id === current.test.id ? { ...entry, review: true, test: { ...test, id: current.test.id } } : entry) });
          setSelected((old) => old.filter((id) => id !== current.test.id));
          setEdit(undefined);
        } catch { setNote({ text: "Enter a test with a name, request and assertions.", error: true }); }
      }}>Apply case edits</Button>
    </Dialog>}
  </div>;
}
