/** Purpose: Compares source evidence against imported requests and saves reviewed native resources atomically. */

import { createHash } from "node:crypto";
import { discover, frameworks, languages, sourceLimits, type Endpoint, type Source } from "@/engine/discovery/source";
import { sourceText } from "@/lib/imports/source-archive";
import { fingerprint, identity, nativeDraft, suggestedCases, type Review, type SourceChange } from "@/features/workspace/source-review";
import { nameOf, object, optionalId, sensitiveName, WorkspaceInputError } from "@/features/workspace/workspace-data";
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

function constraints(endpoint: Endpoint) {
  const success = endpoint.statuses.filter((code) => code >= 200 && code < 300);
  const invalid = endpoint.statuses.filter((code) => code === 400 || code === 422);
  return { fields: endpoint.fields.filter((field) => !sensitiveName.test(field.name)).slice(0, 24), auth: endpoint.auth,
    ...(success.length === 1 && { success: success[0] }), ...(invalid.length === 1 && { invalid: invalid[0] }) };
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
  const requests = await tx.$queryRaw<{ id: string; name: string; method: string | null; url: string | null;
    config: unknown; updatedAt: Date }[]>`
    SELECT r.id, r.name, r.method, r.url, r."updatedAt", jsonb_build_object('discovery',r.config->'discovery') AS config
    FROM "SavedRequest" r JOIN "Project" p ON p.id=r."projectId"
    WHERE p.id=${projectId}::uuid AND p."workspaceId"=${access.id}::uuid LIMIT 5001`;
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
    const grouped = new Map(previous.map((item) => [item.id, item.suites]));
    for (const suite of suites) if (suite.requestId) grouped.get(suite.requestId)?.push(suite.name);
  }
  return { requests, previous, sources: [...sources].slice(0, 100) };
}

export async function recordSourceChanges(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId: string,
  scan: ReturnType<typeof analyzeSource>, approved: unknown) {
  const { previous, requests } = await sourceCatalog(tx, access, projectId, scan.source);
  const requestsById = new Map(requests.map((item) => [item.id, item.updatedAt.getTime()]));
  const changes = compareSource(scan.endpoints, previous);
  if (JSON.stringify(approved) !== JSON.stringify(changes)) throw new WorkspaceInputError("The source comparison changed. Analyze again before recording changes.");
  const routes = new Map(scan.endpoints.map((item) => [identity(item), item]));
  const full = await tx.savedRequest.findMany({ where: { projectId, project: { workspaceId: access.id },
    id: { in: previous.map((item) => item.id) } }, select: { id: true, config: true, updatedAt: true } });
  const byId = new Map(full.map((item) => [item.id, item]));
  const observedAt = new Date().toISOString();
  let count = 0;
  for (const item of previous) {
    const row = byId.get(item.id);
    if (!row || row.updatedAt.getTime() !== requestsById.get(item.id)) throw new WorkspaceInputError("The source comparison changed. Analyze again.");
    const config = object(row.config);
    const discovery = object(config.discovery);
    const endpoint = routes.get(item.key);
    if (endpoint?.unresolved.length) continue;
    const modified = endpoint && item.hash !== hash(fingerprint(endpoint));
    if (!modified && endpoint && !discovery.observation) continue;
    if (++count > 120) throw new WorkspaceInputError("Too many affected requests. Narrow the source selection.");
    // A missing declaration in a partial scan is only a possible removal.
    const observation = !endpoint ? { change: "Missing from scan", observedAt, latest: scan.revision }
      : modified ? { change: "Modified", observedAt, latest: scan.revision, ...constraints(endpoint) } : undefined;
    await tx.savedRequest.update({ where: { id: row.id, projectId, updatedAt: row.updatedAt },
      data: { config: storedJson({ ...config, discovery: { ...discovery, observation } }, 64 * 1024) } });
  }
  return { count };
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
      file: endpoint.file, line: endpoint.line, framework: endpoint.framework, ...constraints(endpoint) };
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
