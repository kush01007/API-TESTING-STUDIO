/** Purpose: Sets up installed CLI commands, generated GitHub workflows and scoped access credentials. */

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { yaml } from "@codemirror/lang-yaml";
import { Button, LoadingState, Notice, StatusBadge } from "@/features/playground/workspace-controls";
import { CopyButton, JsonEditor } from "@/features/playground/workspace-code";
import { generateStudioWorkflow, type WorkflowOptions } from "@/features/workspace/ci-workflow";
import { teamRequest } from "@/features/workspace/team-client";
import type { WorkspaceSummary } from "@/features/workspace/team-data";
import { Blank, Dialog } from "./controls";
import { LocalAgents } from "./local-agents";
import { ActionMenu } from "./action-menu";

type Choice = { id: string; name: string };
type Catalog = { environments: Choice[]; suites: Choice[]; workflows: Choice[]; baselines: Choice[] };
type Credential = Choice & { projectId: string; ownerId: string | null; prefix: string; permission: string;
  createdAt: string; expiresAt: string; lastUsedAt: string | null; revokedAt: string | null };
const formatDate = (date: string | null) => date ? new Date(date).toLocaleDateString() : "—";
const errorText = (error: unknown) => error instanceof Error ? error.message : "The automation service is unavailable.";
const yamlLanguage = yaml();

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label><span>{label}</span>{children}</label>;
}

function Pick({ label, value, options, onChange, placeholder = "Choose…" }: {
  label: string; value: string; options: Choice[]; onChange: (value: string) => void; placeholder?: string;
}) {
  return <Field label={label}><select className="studio-control" value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">{placeholder}</option>{options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
  </select></Field>;
}

export type CiSetup = { project: string; kind: WorkflowOptions["kind"]; definition: string };

export function CiSettings({ workspace, view, initialSetup }: { workspace: WorkspaceSummary; view: "integrations" | "tokens"; initialSetup?: CiSetup }) {
  const [projects, setProjects] = useState<Choice[]>();
  const [project, setProject] = useState(initialSetup?.project ?? "");
  const [catalog, setCatalog] = useState<Catalog>();
  const [cases, setCases] = useState<Choice[]>([]);
  const [tokens, setTokens] = useState<(Credential & { status: string })[]>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ action: "create" | "rotate" | "revoke"; token?: Credential }>();
  const [secret, setSecret] = useState("");
  const [kind, setKind] = useState<WorkflowOptions["kind"]>(initialSetup?.kind ?? "suite");
  const [definition, setDefinition] = useState(initialSetup?.definition ?? "");
  const [environment, setEnvironment] = useState("");
  const [caseId, setCaseId] = useState("");
  const [repository, setRepository] = useState("");
  const [sha, setSha] = useState("");
  const [branchText, setBranchText] = useState("main");
  const [push, setPush] = useState(false);
  const [pull, setPull] = useState(false);
  const [cancelSuperseded, setCancel] = useState(true);
  const [allowFailure, setAllowFailure] = useState(false);
  const [timeout, setTimeoutValue] = useState(600);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    teamRequest<{ projects: Choice[] }>("projects", "GET", undefined, controller.signal, workspace.id)
      .then(({ projects }) => { if (!controller.signal.aborted) { setProjects(projects); setOrigin(window.location.origin); } })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [workspace.id, retry]);
  useEffect(() => {
    if (view !== "tokens") return;
    const controller = new AbortController();
    teamRequest<{ items: Credential[] }>("ci-credentials", "GET", undefined, controller.signal, workspace.id)
      .then(({ items }) => {
        const now = Date.now();
        if (!controller.signal.aborted) setTokens(items.map((item) => ({ ...item,
          status: item.revokedAt ? "Revoked" : +new Date(item.expiresAt) <= now ? "Expired" : "Active" })));
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [workspace.id, view, retry]);
  useEffect(() => {
    if (view !== "integrations" || !project) return;
    const controller = new AbortController();
    teamRequest<Catalog>("ci?" + new URLSearchParams({ catalog: "1", project }), "GET", undefined, controller.signal, workspace.id)
      .then((data) => { if (!controller.signal.aborted) setCatalog(data); })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [project, workspace.id, view, retry]);
  useEffect(() => {
    if (view !== "integrations" || !project || !definition || kind !== "suite") return;
    const controller = new AbortController();
    teamRequest<Choice[]>("ci?" + new URLSearchParams({ project, suite: definition }), "GET", undefined, controller.signal, workspace.id)
      .then((data) => { if (!controller.signal.aborted) setCases(data); })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [definition, kind, project, retry, view, workspace.id]);

  async function manage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const result = await teamRequest<{ secret?: string }>("ci-credentials", "POST", {
        action: dialog.action, id: dialog.token?.id, name: form.get("name"), projectId: form.get("project"),
        type: form.get("type"), permission: form.get("permission"), days: Number(form.get("days")),
      }, undefined, workspace.id);
      setDialog(undefined);
      setSecret(result.secret ?? "");
      setRetry((value) => value + 1);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  const commands = definition ? `studio run ${kind} --server ${origin} --id ${definition}${environment ? ` --environment ${environment}` : ""}${caseId ? ` --case ${caseId}` : ""} --json-out studio.json --junit-out studio.xml`
    : `studio list suites --server ${origin}`;
  const [contracts, setContracts] = useState(false);
  const [breaking, setBreaking] = useState(false);
  const yamlText = generateStudioWorkflow({ repository, sha, project, definition, environment, caseId, kind, contracts, breaking,
    branches: branchText.split(",").map((name) => name.trim()).filter(Boolean), push, pull, cancelSuperseded, allowFailure, timeout });
  function download() {
    const url = URL.createObjectURL(new Blob([yamlText], { type: "text/yaml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "api-testing.yml";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
  const definitions = catalog?.[{ suite: "suites", workflow: "workflows", regression: "baselines" }[kind] as keyof Catalog] ?? [];
  return <div className="dp-ci-stack">
    {view === "integrations" && <LocalAgents />}
    {error && !dialog && <Notice tone="error" action={<Button onClick={() => { setError(""); setRetry((value) => value + 1); }}>Retry</Button>}>{error}</Notice>}
    {view === "tokens" ? <>
      <div className="dp-ci-actions"><Button onClick={() => setDialog({ action: "create" })} disabled={!projects?.length}>Create token</Button></div>
      {!tokens && !error ? <LoadingState>Loading access tokens…</LoadingState> : !tokens?.length ? <Blank title="No access tokens">Create a token scoped to a saved project.</Blank>
        : <div className="dp-ci-table"><table><thead><tr><th>Name</th><th>Scope</th><th>Created</th><th>Last used</th><th>Expires</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {tokens.map((token) => {
            const { status } = token;
            return <tr key={token.id}><td><strong>{token.name}</strong><small>{token.ownerId ? "Personal" : "Workspace"} · {token.prefix}…</small></td>
              <td>{projects?.find(({ id }) => id === token.projectId)?.name ?? "Unavailable project"}<small>{token.permission === "EXECUTE" ? "Read and execute" : "Read"}</small></td>
              <td>{formatDate(token.createdAt)}</td><td>{formatDate(token.lastUsedAt)}</td><td>{formatDate(token.expiresAt)}</td><td><StatusBadge>{status}</StatusBadge></td>
              <td>{status === "Active" && <ActionMenu label={`Actions for ${token.name}`} actions={[
                { label: "Rotate token", run: () => setDialog({ action: "rotate", token }) },
                { label: "Revoke token", danger: true, run: () => setDialog({ action: "revoke", token }) }]} />}</td></tr>;
          })}
        </tbody></table></div>}
    </> : <>
      <section><h3>CLI</h3><p>Install the released package or the verified tarball, then sign in using an access token from this workspace.</p>
        <div className="dp-ci-actions"><code>npm install -g ./api-testing-studio-cli-0.2.0.tgz</code><CopyButton label="Copy install command" text="npm install -g ./api-testing-studio-cli-0.2.0.tgz" /></div>
        <div className="dp-ci-actions"><code>studio auth login --server {origin}</code><CopyButton label="Copy login command" text={`studio auth login --server ${origin}`} /></div>
      </section>
      <div className="dp-aligned-form">
        <Pick label="Project" value={project} options={projects ?? []} onChange={(value) => { setProject(value); setDefinition(""); setEnvironment(""); setCaseId(""); setCases([]); setCatalog(undefined); }} />
        <Field label="Execution type"><select className="studio-control" value={kind} onChange={(event) => { setKind(event.target.value as typeof kind); setDefinition(""); setCaseId(""); setCases([]); }}>
          <option value="suite">Test suite</option><option value="workflow">Workflow</option><option value="regression">Regression baseline</option></select></Field>
        <Pick label="Saved definition" value={definition} options={definitions} onChange={(value) => { setDefinition(value); setCaseId(""); setCases([]); }} />
        {kind === "suite" && definition && <Pick label="Test case" value={caseId} options={cases} onChange={setCaseId} placeholder="All cases" />}
        <Pick label="Environment" value={environment} options={catalog?.environments ?? []} onChange={setEnvironment} placeholder="No environment" />
      </div>
      <div className="dp-ci-actions"><code>{commands}</code><CopyButton label="Copy CLI command" text={commands} /></div>
      <section><h3>GitHub Actions</h3><p>Add a GitHub secret named <code>STUDIO_TOKEN</code> and a repository variable named <code>STUDIO_SERVER</code>. Pin the reusable workflow to its published commit SHA.</p>
        <p>For a private tarball release, configure <code>STUDIO_CLI_TARBALL</code> and <code>STUDIO_CLI_SHA256</code> as repository variables.</p>
        <p>For private APIs, set <code>STUDIO_LOCAL_DEVICE</code> to your scoped headless device ID and use a personal project token.</p>
        <div className="dp-aligned-form">
          <Field label="Studio workflow repository"><input className="studio-control" placeholder="owner/repository" value={repository} onChange={(event) => setRepository(event.target.value)} /></Field>
          <Field label="Workflow commit SHA"><input className="studio-control" value={sha} maxLength={40} onChange={(event) => setSha(event.target.value)} /></Field>
          <Field label="Trigger branches"><input className="studio-control" value={branchText} onChange={(event) => setBranchText(event.target.value)} /></Field>
          <Field label="Timeout in seconds"><input className="studio-control" type="number" min="1" max="3600" value={timeout} onChange={(event) => setTimeoutValue(+event.target.value)} /></Field>
        </div>
        <div className="dp-ci-actions">
          <label><input type="checkbox" checked={push} onChange={(event) => setPush(event.target.checked)} /> Push</label>
          <label><input type="checkbox" checked={pull} onChange={(event) => setPull(event.target.checked)} /> Trusted pull requests</label>
          <label><input type="checkbox" checked={cancelSuperseded} onChange={(event) => setCancel(event.target.checked)} /> Cancel superseded runs</label>
          <label><input type="checkbox" checked={allowFailure} onChange={(event) => setAllowFailure(event.target.checked)} /> Continue on failure</label>
          <label><input type="checkbox" checked={contracts} onChange={(event) => setContracts(event.target.checked)} /> Fail on contract violations</label>
          <label><input type="checkbox" checked={breaking} onChange={(event) => setBreaking(event.target.checked)} /> Check for breaking changes</label>
        </div>
      </section>
      {yamlText ? <><JsonEditor value={yamlText} onChange={() => {}} label="Workflow YAML" disabled compact sourceLanguage={yamlLanguage} />
        <div className="dp-ci-actions"><CopyButton label="Copy workflow" text={yamlText} /><Button onClick={download}>Download workflow</Button></div></>
        : <Notice>Select a saved definition and enter the workflow repository and commit SHA to generate YAML.</Notice>}
    </>}
    {dialog && <Dialog title={dialog.action === "create" ? "Create access token" : dialog.action === "rotate" ? "Rotate access token" : "Revoke access token"}
      close={() => setDialog(undefined)} locked={busy} restoreFocus>
      <form className="dp-aligned-form" onSubmit={manage}>
        {error && <Notice tone="error">{error}</Notice>}
        {dialog.action === "create" && <>
          <Field label="Token name"><input className="studio-control" name="name" required maxLength={100} autoFocus /></Field>
          <Field label="Project"><select className="studio-control" name="project" required><option value="">Choose a project</option>
            {projects?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
          <Field label="Ownership"><select className="studio-control" name="type"><option value="personal">Personal</option>
            {workspace.type === "TEAM" && workspace.role === "OWNER" && <option value="workspace">Workspace automation</option>}</select></Field>
          <Field label="Permission"><select className="studio-control" name="permission"><option value="READ">Read</option>
            {workspace.role !== "VIEWER" && <option value="EXECUTE">Read and execute</option>}</select></Field>
        </>}
        {dialog.token && <p>{dialog.token.name}. The current credential will stop working immediately.</p>}
        {dialog.action !== "revoke" && <Field label="Expires in days"><input name="days" className="studio-control" type="number" defaultValue={30} min={1} max={90} required /></Field>}
        <div className="dp-ci-actions"><Button onClick={() => setDialog(undefined)} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : dialog.action === "revoke" ? "Revoke token" : dialog.action === "rotate" ? "Rotate token" : "Create token"}</Button></div>
      </form>
    </Dialog>}
    {secret && <Dialog title="Copy your access token" description="This is the only time the token is shown." close={() => setSecret("")} restoreFocus>
      <input className="studio-control dp-ci-secret" value={secret} aria-label="New access token" autoComplete="off" spellCheck={false} readOnly />
      <div className="dp-ci-actions"><CopyButton label="Copy token" text={secret} /><Button onClick={() => setSecret("")}>Done</Button></div>
    </Dialog>}
  </div>;
}
