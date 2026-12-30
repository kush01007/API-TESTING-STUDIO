/** Purpose: Reads authorized GitHub App repositories through a fixed, bounded API surface. */

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { currentSessionToken } from "@/lib/auth";
import { appOrigin } from "@/lib/env";
import { jsonResponse, readJson } from "@/lib/http";
import { decryptEnvironmentSecret, encryptEnvironmentSecret, environmentSecretStorageAvailable } from "@/lib/security/environment-secrets";
import { allowedSource, sourceLimits } from "@/engine/discovery/source";
import { sourceText } from "@/lib/imports/source-archive";
import { object, WorkspaceInputError } from "@/features/workspace/workspace-data";

const api = "https://api.github.com";
const callback = "/api/workspace/source/github";
const production = process.env.NODE_ENV === "production";
const cookie = (kind: string) => (production ? "__Host-" : "") + "studio-github-" + kind;
const options = { httpOnly: true, secure: production, sameSite: "lax" as const, path: "/" };
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const config = () => ({ id: process.env.GITHUB_APP_CLIENT_ID?.trim(), secret: process.env.GITHUB_APP_CLIENT_SECRET?.trim(), origin: appOrigin() });
export function githubConfigured() {
  const { id, secret, origin } = config();
  return !!(id && secret && origin && environmentSecretStorageAvailable());
}
const denied = () => jsonResponse({ message: "GitHub access expired or was revoked. Reconnect and check repository permissions." }, 403);
async function binding(user: string, workspace: string, kind: string) {
  const session = await currentSessionToken();
  if (!session) throw denied();
  return digest([user, workspace, kind, session, config().id].join(":"));
}
async function store(user: string, workspace: string, kind: string, value: string, seconds: number) {
  const encrypted = encryptEnvironmentSecret(JSON.stringify({ value, expires: Date.now() + seconds * 1000 }), workspace, await binding(user, workspace, kind));
  (await cookies()).set(cookie(kind), Buffer.from(JSON.stringify(encrypted)).toString("base64url"), { ...options, maxAge: seconds });
}
async function load(user: string, workspace: string, kind: string) {
  const raw = (await cookies()).get(cookie(kind))?.value;
  if (!raw) return;
  try {
    const data = JSON.parse(decryptEnvironmentSecret(JSON.parse(Buffer.from(raw, "base64url").toString()), workspace, await binding(user, workspace, kind)));
    if (data.expires > Date.now() && typeof data.value === "string") return data.value as string;
  } catch { return; }
}

export async function startGithub(user: string, workspace: string, project: string) {
  if (!githubConfigured()) throw jsonResponse({ message: "GitHub App access is unavailable on this deployment." }, 409);
  const { id, origin } = config();
  const state = workspace + "." + randomBytes(32).toString("base64url"), verifier = randomBytes(48).toString("base64url");
  await store(user, workspace, "challenge", JSON.stringify({ state, verifier, project }), 600);
  const params = new URLSearchParams({ client_id: id!, redirect_uri: origin + callback, state, code_challenge: digest(verifier), code_challenge_method: "S256" });
  return { url: "https://github.com/login/oauth/authorize?" + params };
}

export async function finishGithub(user: string, workspace: string, state: string, code: string) {
  const challenge = await load(user, workspace, "challenge");
  (await cookies()).delete(cookie("challenge"));
  if (!challenge || !githubConfigured()) throw denied();
  const { state: expected, verifier, project } = JSON.parse(challenge);
  if (!state || expected !== state || !code || code.length > 512) throw denied();
  const { id, secret, origin } = config();
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id!, client_secret: secret!, code, redirect_uri: origin + callback, code_verifier: verifier }),
  });
  const result = await readJson(response, 8192);
  if (!response.ok || !result.ok) throw denied();
  const data = object(result.value);
  if (typeof data.access_token !== "string" || !data.access_token.startsWith("ghu_") || data.access_token.length > 512 ||
      typeof data.expires_in !== "number" || data.expires_in < 1 || !Number.isSafeInteger(data.expires_in)) throw denied();
  await store(user, workspace, "access", data.access_token, Math.min(28800, data.expires_in));
  return new Response(null, { status: 303, headers: { Location: "/?" + new URLSearchParams({ workspace, project, view: "openapi", source: "github" }),
    "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

export async function githubSession(user: string, workspace: string) {
  const configured = githubConfigured();
  const token = configured ? await load(user, workspace, "access") : undefined;
  return { configured, token };
}

export async function disconnectGithub(user: string, workspace: string) {
  const { token } = await githubSession(user, workspace);
  (await cookies()).delete(cookie("access"));
  (await cookies()).delete(cookie("challenge"));
  if (!token) return { disconnected: true };
  const { id, secret } = config();
  const revoked = await fetch(api + "/applications/" + encodeURIComponent(id!) + "/token", {
    method: "DELETE", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Basic " + Buffer.from(id + ":" + secret).toString("base64"), "Content-Type": "application/json", Accept: "application/vnd.github+json" },
    body: JSON.stringify({ access_token: token }),
  }).then((response) => response.ok).catch(() => false);
  return { disconnected: true, revoked };
}

function repository(value: unknown) {
  if (typeof value !== "string" || !/^[\w-]{1,39}\/[\w.-]{1,100}$/.test(value) || /\/\.{1,2}$/.test(value)) throw new WorkspaceInputError("Enter a repository as owner/name.");
  return value;
}
function revision(value: unknown) {
  if (typeof value !== "string" || !/^[0-9a-f]{40}$/.test(value)) throw new WorkspaceInputError("Select a valid repository revision.");
  return value;
}

export async function repositoryAction(data: Record<string, unknown>, token: string | undefined, signal: AbortSignal, fetcher = fetch) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(22000)]);
  async function get(path: string, limit = 1024 * 1024) {
    const response = await fetcher(api + path, { redirect: "error", cache: "no-store", signal: deadline,
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10", ...(token && { Authorization: "Bearer " + token }) } });
    if (response.status === 429 || response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0") throw jsonResponse({ message: "GitHub rate limit reached. Try again later." }, 429);
    if (response.status === 401 || response.status === 403) throw denied();
    if (response.status === 404 || response.status === 409) throw jsonResponse({ message: "Repository, branch or file unavailable. Check access and select it again." }, 404);
    const result = await readJson(response, limit);
    if (!response.ok || !result.ok) throw new WorkspaceInputError("GitHub returned an unavailable or oversized listing. Narrow the selection.");
    return result.value;
  }
  if (data.action === "repositories") {
    if (!token) throw denied();
    const installations = object(await get("/user/installations?per_page=20")).installations;
    if (!Array.isArray(installations)) throw denied();
    const repositories: string[] = [];
    for (const item of installations.slice(0, 10)) {
      const id = object(item).id;
      if (!Number.isSafeInteger(id)) continue;
      const rows = object(await get("/user/installations/" + id + "/repositories?per_page=100", 2 * 1024 * 1024)).repositories;
      if (Array.isArray(rows)) for (const row of rows) repositories.push(repository(object(row).full_name));
    }
    return { repositories, limited: installations.length > 10 || repositories.length >= 100 };
  }
  const repo = repository(data.repository);
  const root = "/repos/" + repo;
  if (data.action === "branches") {
    const branches = await get(root + "/branches?per_page=100");
    if (!Array.isArray(branches)) throw denied();
    return { branches: branches.map((item) => object(item).name).filter((name) => typeof name === "string") };
  }
  const branch = data.branch;
  if (typeof branch !== "string" || !/^[\w./-]{1,160}$/.test(branch) || branch.includes("..") || branch.startsWith("/")) throw new WorkspaceInputError("Select a supported branch name.");
  const commit = object(await get(root + "/branches/" + encodeURIComponent(branch))).commit;
  const sha = revision(object(commit).sha);
  if (data.action === "files" && data.revision !== sha) throw jsonResponse({ message: "This branch changed. Refresh its files before analysis." }, 409);
  const directory = data.directory ?? "";
  if (typeof directory !== "string" || directory.length > 200 || directory && !allowedSource(directory + "/file.ts")) throw new WorkspaceInputError("Enter a relative source directory.");
  const tree = object(await get(root + "/git/trees/" + sha + "?recursive=1", 3 * 1024 * 1024));
  if (tree.truncated || !Array.isArray(tree.tree)) throw new WorkspaceInputError("Repository tree is too large. Upload selected files instead.");
  const entries = tree.tree.map(object).filter((item) => item.type === "blob" && ["100644", "100755"].includes(String(item.mode)) &&
    typeof item.path === "string" && (data.contract === true
      ? /\.(json|ya?ml)$/i.test(item.path) && allowedSource(item.path.replace(/\.(json|ya?ml)$/i, ".ts"))
      : allowedSource(item.path)) && (!directory || item.path.startsWith(directory + "/")) &&
    typeof item.size === "number" && item.size > 0 && item.size <= sourceLimits.file);
  if (data.action === "tree") return { revision: sha, paths: entries.slice(0, 500).map(({ path }) => path), limited: entries.length > 500 };
  if (data.action !== "files" || !Array.isArray(data.paths) || !data.paths.length || data.paths.length > sourceLimits.files) throw new WorkspaceInputError("Select up to 40 source files.");
  const files = [];
  let size = 0;
  for (const path of new Set(data.paths)) {
    const entry = entries.find((item) => item.path === path);
    if (!entry || (size += Number(entry.size)) > sourceLimits.bytes) throw new WorkspaceInputError("Select eligible files totaling at most 1 MiB.");
    const blob = object(await get(root + "/git/blobs/" + revision(entry.sha), 240000));
    if (blob.encoding !== "base64" || typeof blob.content !== "string" || blob.sha !== entry.sha) throw new WorkspaceInputError("GitHub could not supply this source file.");
    const bytes = Buffer.from(blob.content, "base64");
    if (bytes.length !== entry.size) throw new WorkspaceInputError("The source file size changed.");
    const input = sourceText(data.contract === true ? String(path).replace(/\.(json|ya?ml)$/i, ".ts") : String(path), bytes);
    files.push({ ...input, path: String(path) });
  }
  return { files, revision: sha };
}
