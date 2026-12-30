/** Purpose: Selects a GitHub repository, branch and bounded set of source files. */

import { useEffect, useState } from "react";
import { Button, Dropdown, Notice } from "@/features/playground/workspace-controls";
import { teamRequest } from "@/features/workspace/team-client";
import type { Source } from "@/engine/discovery/source";
import { SearchField } from "./controls";

type Session = { connected: boolean; configured: boolean };
type Tree = { paths: string[]; revision: string; limited: boolean };
export function GithubSource({ workspaceId, projectId, load, busy, run, clear, contract }: {
  contract?: boolean;
  workspaceId: string; projectId: string; busy: boolean; run: (label: string, task: (signal: AbortSignal) => Promise<void>) => void;
  load: (files: Source[], source: string, revision: string, repository: { repository: string; branch: string; path: string }) => void; clear: () => void;
}) {
  const [session, setSession] = useState<Session>();
  const [repositories, setRepositories] = useState<string[]>([]);
  const [repo, setRepo] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [branch, setBranch] = useState("");
  const [directory, setDirectory] = useState("");
  const [search, setSearch] = useState("");
  const [tree, setTree] = useState<Tree>();
  const [paths, setPaths] = useState<string[]>([]);
  const [note, setNote] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    teamRequest<Session>("source/github", "POST", { projectId, action: "status" }, controller.signal, workspaceId)
      .then(setSession).catch(() => { if (!controller.signal.aborted) setNote("Could not check GitHub access."); });
    return () => controller.abort();
  }, [workspaceId, projectId]);
  function reset() { setTree(undefined); setPaths([]); clear(); }
  function request<T>(action: string, signal: AbortSignal) {
    return teamRequest<T>("source/github", "POST", { projectId, action, repository: repo, branch, directory, paths, revision: tree?.revision, contract }, signal, workspaceId);
  }
  return <div className="dp-source-fields">
    <div className="dp-pane-toolbar">
      {session?.configured && <Button disabled={busy} onClick={() => run("Checking GitHub…", async (signal) => {
        if (session.connected) {
          const result = await request<{ revoked: boolean }>("disconnect", signal);
          setNote(result.revoked ? "Disconnected." : "Disconnected locally. Revoke the app in GitHub to end any remaining access.");
          setSession({ ...session, connected: false }); setRepositories([]); setRepo(""); setBranches([]); reset();
        } else {
          const { url } = await request<{ url: string }>("connect", signal);
          if (new URL(url).origin === "https://github.com") window.location.assign(url);
        }
      })}>{session.connected ? "Disconnect GitHub" : "Connect GitHub"}</Button>}
      {session?.connected && <Button disabled={busy} onClick={() => run("Loading repositories…", async (signal) => {
        const result = await request<{ repositories: string[]; limited: boolean }>("repositories", signal);
        setRepositories(result.repositories); setNote(result.limited ? "Partial list. Enter a repository name directly to open another." : "");
      })}>Browse repositories</Button>}
      {session && !session.configured && <span className="text-secondary">Public repositories are available. Private access requires a configured GitHub App.</span>}
    </div>
    {note && <Notice>{note}</Notice>}
    {repositories.length > 0 && <><SearchField label="Search repositories" value={search} onChange={setSearch} />
      <Dropdown label="Repository" value={repo} options={repositories.filter((item) => item.toLowerCase().includes(search.toLowerCase())).map((value) => ({ value, label: value }))}
        onChange={(value) => { setRepo(value); setBranches([]); reset(); }} /></>}
    <div className="dp-pane-toolbar">
      <input className="studio-control" aria-label="GitHub repository" placeholder="owner/repository" value={repo} disabled={busy} onChange={(e) => { setRepo(e.target.value); setBranches([]); reset(); }} />
      <Button disabled={busy || !repo.trim()} onClick={() => run("Loading branches…", async (signal) => {
        const { branches } = await request<{ branches: string[] }>("branches", signal);
        setBranches(branches); setBranch(branches[0] ?? ""); reset();
      })}>Load branches</Button>
      {branches.length > 0 && <Dropdown label="Branch" value={branch} disabled={busy} options={branches.map((value) => ({ value, label: value }))}
        onChange={(value) => { setBranch(value); reset(); }} />}
      <input className="studio-control" aria-label="Repository directory" placeholder="Directory (optional)" disabled={busy} value={directory} onChange={(e) => { setDirectory(e.target.value); reset(); }} />
      <Button disabled={busy || !branch || !branches.length} onClick={() => run("Reading repository tree…", async (signal) => {
        const result = await request<Tree>("tree", signal);
        reset(); setTree(result); setPaths(paths.filter((path) => result.paths.includes(path)));
      })}>{tree ? "Refresh revision" : "List files"}</Button>
    </div>
    {tree && <><p>Revision {tree.revision.slice(0, 12)} · {tree.paths.length} files{tree.limited && " · Select a directory to narrow the list"}</p>
      <div className="dp-source-list">{tree.paths.map((path) => <label key={path} className="dp-check">
        <input type="checkbox" checked={paths.includes(path)} disabled={busy || paths.length >= 40 && !paths.includes(path)}
          onChange={(e) => setPaths(e.target.checked ? contract ? [path] : [...paths, path] : paths.filter((item) => item !== path))} />{path}</label>)}</div>
      <Button disabled={busy || !paths.length} onClick={() => run("Fetching selected files…", async (signal) => {
        const result = await request<{ files: Source[]; revision: string }>("files", signal);
        load(result.files, (repo + "@" + branch + "/" + directory).slice(0, 100), result.revision, { repository: repo, branch, path: paths[0] });
      })}>Preview selected files</Button></>}
  </div>;
}
