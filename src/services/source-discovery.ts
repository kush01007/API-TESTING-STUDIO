/** Purpose: Compares source evidence against imported requests and saves reviewed native resources atomically. */

import { createHash } from "node:crypto";
import { discover, frameworks, languages, sourceLimits, type Endpoint, type Source } from "@/engine/discovery/source";
import { sourceText } from "@/lib/imports/source-archive";
import { fingerprint, identity, nativeDraft, suggestedCases, type Review, type SourceChange } from "@/features/workspace/source-review";
import { nameOf, object, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { createSavedRequest } from "./endpoint.service";
import { writeAutomation, storedJson } from "./automation.service";
import { type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export function analyzeSource(data: Record<string, unknown>) {
  const framework = frameworks.find((item) => item === data.framework);
  const language = languages.find((item) => item === data.language);
  if (data.framework && !framework || data.language && !language) throw new WorkspaceInputError("Choose a supported language and framework.");
  if (!Array.isArray(data.files) || !data.files.length || data.files.length > sourceLimits.files) throw new WorkspaceInputError("Select one to 40 source files.");
  let size = 0;
  const paths = new Set<string>();
  const files: Source[] = data.files.map((value) => {
    const { path, text } = object(value);
    if (typeof path !== "string" || typeof text !== "string" || !text.isWellFormed() || paths.has(path)) throw new WorkspaceInputError("Use distinct UTF-8 source files.");
    paths.add(path);
    const bytes = Buffer.from(text);
    if ((size += bytes.length) > sourceLimits.bytes) throw new WorkspaceInputError("Select at most 1 MiB of source.");
    return sourceText(path, bytes);
  });
  const source = nameOf(data.source);
  const revision = typeof data.revision === "string" && /^[a-f0-9]{40}$/.test(data.revision) ? data.revision : undefined;
  const scan = discover(files, framework, language);
  const seen = new Set<string>();
  for (const endpoint of scan.endpoints) {
    const key = identity(endpoint);
    if (seen.has(key)) endpoint.unresolved.push("Duplicate route declaration");
    seen.add(key);
  }
  return { ...scan, source, revision };
}

type Previous = { id: string; name: string; key: string; hash: string; revision?: string; suites: string[] };
export function compareSource(endpoints: Endpoint[], previous: Previous[]): SourceChange[] {
  const keys = new Set(endpoints.map(identity));
  const before = new Map(previous.map((row) => [row.key, row]));
  const changes = endpoints.map((endpoint): SourceChange => {
    const key = identity(endpoint), row = before.get(key);
    return { key, status: !row ? "Added" : row.hash === hash(fingerprint(endpoint)) ? "Unchanged" : "Modified",
      request: row?.name, suites: row?.suites ?? [], previous: row?.revision };
  });
  for (const row of previous) if (!keys.has(row.key)) changes.push({ key: row.key, status: "Removed", request: row.name, suites: row.suites, previous: row.revision });
  return changes;
}

export async function sourceCatalog(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, source: string) {
  const requests = await tx.savedRequest.findMany({ where: { projectId, project: { workspaceId: access.id } },
    select: { id: true, name: true, method: true, url: true, config: true, updatedAt: true }, take: 5001 });
  if (requests.length > 5000) throw new WorkspaceInputError("Select a project with at most 5,000 requests for duplicate checking.");
  const previous: Previous[] = [];
  const sources = new Set<string>();
  for (const row of requests) {
    const config = row.config as { discovery?: { source: string; key: string; hash: string; revision?: string } } | null;
    const item = config?.discovery;
    if (!item || typeof item.source !== "string" || typeof item.key !== "string" || typeof item.hash !== "string") continue;
    sources.add(item.source);
    if (source === item.source) previous.push({ ...item, id: row.id, name: row.name, suites: [] });
  }
  if (previous.length) {
    const suites = await tx.testSuite.findMany({ where: { projectId, requestId: { in: previous.map(({ id }) => id) } }, select: { requestId: true, name: true } });
    for (const item of previous) item.suites = suites.filter(({ requestId }) => requestId === item.id).map(({ name }) => name);
  }
  return { requests, previous, sources: [...sources].slice(0, 100) };
}

export function conflicts(rows: { name: string; method: string | null; url: string | null }[], name: string, method: string, url: string) {
  return rows.some((row) => row.name.toLowerCase() === name.toLowerCase() || row.method === method && row.url === url);
}

export async function saveSource(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string, data: Record<string, unknown>, scan: ReturnType<typeof analyzeSource>) {
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > 12 || typeof data.base !== "string") throw new WorkspaceInputError("Review up to 12 endpoints per import.");
  const folder = optionalId(data.folderId);
  const { requests, previous } = await sourceCatalog(tx, access, projectId, scan.source);
  const selected = new Set<number>();
  const items = [];
  for (const input of data.items) {
    const row = object(input);
    const index = Number(row.index), endpoint = scan.endpoints[index];
    if (!Number.isSafeInteger(index) || !endpoint || selected.has(index) || row.key !== identity(endpoint) || row.fingerprint !== fingerprint(endpoint)) throw new WorkspaceInputError("The source changed. Analyze and review it again.");
    selected.add(index);
    const params = object(row.params), queryValues = object(row.queryValues);
    if ([...Object.values(params), ...Object.values(queryValues)].some((value) => typeof value !== "string") || typeof row.index !== "number" ||
      [row.path, row.query, row.body, row.status, row.invalid, row.missing, row.bearer].some((value) => typeof value !== "string")) throw new WorkspaceInputError("Check the reviewed request fields.");
    const review: Review = { endpoint, params: params as Record<string, string>, queryValues: queryValues as Record<string, string>, name: nameOf(row.name), path: String(row.path ?? ""),
      query: String(row.query ?? ""), body: String(row.body ?? ""), status: String(row.status ?? ""), invalid: String(row.invalid ?? ""),
      missing: String(row.missing ?? ""), bearer: String(row.bearer ?? "") };
    const { name, draft } = nativeDraft(review, data.base);
    const duplicate = conflicts(requests, name, draft.method, draft.url) || previous.some((item) => item.key === identity(endpoint));
    if (duplicate && row.copy !== true) throw jsonResponse({ message: "A matching request exists. Review the conflict and explicitly choose to import a copy." }, 409);
    const cases = row.tests === true ? suggestedCases(review, data.base) : [];
    if (cases.length && JSON.stringify(cases) !== JSON.stringify(row.cases)) throw new WorkspaceInputError("Review the current test suggestions before saving.");
    const saved = await createSavedRequest(tx, access, projectId, folder, name, draft);
    const discovery = { source: scan.source, key: identity(endpoint), hash: hash(fingerprint(endpoint)), revision: scan.revision,
      file: endpoint.file, line: endpoint.line, framework: endpoint.framework };
    await tx.savedRequest.update({ where: { id: saved.id, projectId }, data: { config: storedJson({ ...draft.config, discovery }, 64 * 1024) } });
    const suite = cases.length ? await writeAutomation(tx, access, projectId, "suites", {
      name: name.slice(0, 90) + " tests", definition: { requestId: saved.id, cases },
    }) : undefined;
    items.push({ id: saved.id, name, suite: suite?.id });
    requests.push({ id: saved.id, name, method: draft.method, url: draft.url, config: null, updatedAt: new Date(saved.revision) });
    previous.push({ ...discovery, name, id: saved.id, suites: [] });
  }
  return { items };
}
