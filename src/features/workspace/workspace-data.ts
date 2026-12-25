/** Purpose: Defines and validates the browser-safe representation of a saved request. */

import type { JsonValue, RequestAuth } from "@/engine/types/request.types";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS, MAX_REQUEST_REDIRECTS, MAX_TIMEOUT_MS } from "@/features/playground/playground-config";
import { safeCredentialReference } from "./request-template";
import { scanAuthoredJson } from "./authored-json";
import { bodyModes, type AdvancedDraft } from "./advanced-draft";
import { cookiePairs, mapCredentialText } from "@/features/playground/credential-text";

export type RequestMethod = (typeof HTTP_METHODS)[number];
export type RequestRow = { key: string; value: string; enabled?: boolean };
export type SavedAuth = ({ type: "none" | "basic" | "bearer" } | Pick<Extract<RequestAuth, { type: "api-key" }>, "type" | "location" | "name">) & { username?: string; value?: string };
export type SavedConfig = { headers: RequestRow[]; queries: RequestRow[]; auth: SavedAuth; body?: JsonValue; bodyText?: string; needsSecrets: boolean; advanced?: AdvancedDraft; maxRedirects?: number };
export type SavedDraft = { method: RequestMethod; url: string; timeoutMs: number; config: SavedConfig };
export type RequestSummary = { id: string; name: string; method: RequestMethod | null; incomplete?: boolean; pending?: boolean; importOrder?: number };
export type SavedRequest = { id: string; name: string; collectionId: string | null; revision: string; method: RequestMethod | null;
  url: string | null; timeoutMs: number | null; config: SavedConfig | null; incomplete?: boolean };
export type CollectionSummary = { id: string; name: string; parentCollectionId: string | null; children: CollectionSummary[]; requests: RequestSummary[]; pending?: boolean; importOrder?: number };
export type ProjectSummary = { id: string; name: string; description: string; requests: RequestSummary[]; collections: CollectionSummary[]; pending?: boolean };
export const WORKSPACE_BODY_LIMIT = 64 * 1024;

export type DraftField = "url" | "params" | "path" | "cookies" | "headers" | "body" | "auth" | "timeout";
export class WorkspaceInputError extends Error {
  constructor(message: string, readonly field?: DraftField) { super(message); }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new WorkspaceInputError("Provide a JSON object.");
  return value as Record<string, unknown>;
}

export function nameOf(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new WorkspaceInputError("Enter a name between 1 and 100 characters.");
  }
  return value.trim();
}

export function descriptionOf(value: unknown = ""): string {
  if (typeof value !== "string" || value.trim().length > 500 || value.includes("\0")) throw new WorkspaceInputError("Use a description up to 500 characters.");
  return value.trim();
}

export function idOf(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) {
    throw new WorkspaceInputError("Provide a valid workspace resource ID.");
  }
  return value.toLowerCase();
}

export function optionalId(value: unknown): string | null {
  return value === undefined || value === null || value === "" ? null : idOf(value);
}

export const sensitiveName = /(?:auth(?:orization)?|password|passwd|credentials?|secret|token|cookie|api[-_ ]?key|private[-_ ]?key|session[-_ ]?id|signature)$/i;

function rowsOf(value: unknown, kind: "headers" | "queries" | "path" | "cookies" | "body"): RequestRow[] {
  const field = kind === "queries" ? "params" : kind;
  if (!Array.isArray(value) || value.length > 100) throw new WorkspaceInputError("Use at most 100 rows in each request section.", field);
  return value.map((item) => {
    const { key, value, enabled } = object(item);
    if (typeof key !== "string" || key.length > 256 || typeof value !== "string" || value.length > 8192 ||
        key.includes("\0") || value.includes("\0") || !key.isWellFormed() || !value.isWellFormed()) {
      throw new WorkspaceInputError("Request rows need valid names and text values.", field);
    }
    if (enabled !== undefined && typeof enabled !== "boolean") throw new WorkspaceInputError("Choose whether the row is enabled.", field);
    return { key, value, ...(enabled === false && { enabled }) };
  });
}

function authOf(value: Record<string, unknown>): SavedAuth {
  const { type, location, name } = value;
  const credential = value.value ?? (type === "bearer" ? value.token : value.password);
  const safe = typeof credential === "string" && safeCredentialReference.test(credential) ? { value: credential } : {};
  if (type === "none") return { type };
  if (type === "bearer") return { type, ...safe };
  if (type === "basic") return { type, ...safe, ...(typeof value.username === "string" && safeCredentialReference.test(value.username) && { username: value.username }) };
  if (type === "api-key" && (location === "header" || location === "query") && typeof name === "string" &&
      name.length <= 128 && !/[\u0000-\u001f\u007f]/.test(name)) {
    return { type, location, name, ...safe };
  }
  throw new WorkspaceInputError("Use a supported authentication scheme and an API key name within 128 characters.", "auth");
}

function queryText(value: string) {
  return new URLSearchParams("value=" + value).get("value") ?? "";
}

/** Keeps malformed JSON unless an identifiable credential assignment makes it unsafe to store as text. */
function unfinishedBodyHasCredentials(text: string, sensitive: (key: string) => boolean, remember: (value: unknown) => void) {
  const keys = /("(?:\\[\s\S]|[^"\\])*"|'[^']*'|\b[\w.-]{1,256})\s*(?:\/\*[\s\S]*?\*\/\s*)*[:=]\s*/g;
  const scalar = /^(?:"(?:\\[\s\S]|[^"\\])*(?:"|$)|'[^']*(?:'|$)|[^,}\]\s]*)/;
  const literal = (value: string): string => {
    try { const decoded: unknown = JSON.parse(value); if (typeof decoded === "string") return decoded; } catch { /* It may still be in progress. */ }
    return value.replace(/^["']|["']$/g, "");
  };
  let unsafe = false;
  for (const match of text.matchAll(keys)) {
    if (!sensitive(literal(match[1]))) continue;
    const value = literal(scalar.exec(text.slice(match.index + match[0].length))?.[0] ?? "");
    if (value && !safeCredentialReference.test(value)) { remember(value); unsafe = true; }
  }
  for (const [value] of text.matchAll(/\b(?:Basic|Bearer)\s+[^"\s,}]+/gi)) {
    if (!safeCredentialReference.test(value)) { remember(value); unsafe = true; }
  }
  return unsafe;
}

/** Uses an allowlist for Auth and removes recognizable credentials from the rest of the draft. */
export function savedDraft(value: unknown): SavedDraft {
  const input = object(value);
  const method = HTTP_METHODS.find((method) => method === input.method);
  if (!method) throw new WorkspaceInputError("Choose a supported HTTP method.");
  if (typeof input.url !== "string" || input.url.length > 4096 || input.url.includes("\0") || !input.url.isWellFormed()) {
    throw new WorkspaceInputError("Keep the URL within 4,096 characters and remove invalid text characters.", "url");
  }
  // Scan the authored URL for credentials without demanding a valid executable address.
  const address = input.url.split("#", 1)[0];
  const queryStart = address.indexOf("?");
  const path = queryStart < 0 ? address : address.slice(0, queryStart);
  const authority = path.trimStart().replace(/[\t\n\r]/g, "").replace(/^(?:[a-z][\w+.-]*:\s*)?[\\/]*\s*/i, "").split(/[\\/]/, 1)[0];
  if (authority.includes("@")) throw new WorkspaceInputError("Remove login credentials from the URL before saving.", "url");
  const urlQuery = queryStart < 0 ? [] : address.slice(queryStart + 1).split("&").map((part) => {
    const separator = part.indexOf("=");
    const rawKey = separator < 0 ? part : part.slice(0, separator);
    return { part, rawKey, key: queryText(rawKey), value: separator < 0 ? "" : queryText(part.slice(separator + 1)) };
  });

  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new WorkspaceInputError(`Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`, "timeout");
  }
  const config = object(input.config);
  const { maxRedirects } = config;
  if (maxRedirects !== undefined && (typeof maxRedirects !== "number" || !Number.isInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > MAX_REQUEST_REDIRECTS)) {
    throw new WorkspaceInputError(`Use between 0 and ${MAX_REQUEST_REDIRECTS} redirects.`);
  }
  const headers = rowsOf(config.headers, "headers");
  const queries = rowsOf(config.queries, "queries");
  const advancedInput = config.advanced === undefined ? undefined : object(config.advanced);
  const authInput = object(config.auth);
  const auth = authOf(authInput);
  const secrets = new Set<string>();
  let needsSecrets = (auth.type !== "none" && (!auth.value || (auth.type === "basic" && !auth.username))) || config.needsSecrets === true;
  const sensitive = (key: string) => sensitiveName.test(key.trim()) ||
    (auth.type === "api-key" && Boolean(auth.name.trim()) && key.trim().toLowerCase() === auth.name.trim().toLowerCase());
  function remember(value: unknown) {
    if (typeof value !== "string" || !value.trim() || safeCredentialReference.test(value)) return;
    secrets.add(value);
    const credential = /^(?:Basic|Bearer)\s+(\S+)/i.exec(value)?.[1];
    if (credential) secrets.add(credential);
  }
  for (const key of ["token", "username", "password", "value"]) remember(authInput[key]);
  for (const { key, value } of [...headers, ...queries]) if (sensitive(key)) remember(value);
  for (const { key, value } of headers) if (key.toLowerCase().trim() === "cookie") for (const pair of cookiePairs(value)) remember(pair.value);
  for (const { key, value } of urlQuery) if (sensitive(key)) remember(value);

  const additional = advancedInput && {
    path: rowsOf(advancedInput.path ?? [], "path"),
    cookies: rowsOf(advancedInput.cookies ?? [], "cookies"),
    form: rowsOf(advancedInput.form ?? [], "body"),
    multipart: Array.isArray(advancedInput.multipart) && advancedInput.multipart.length <= 100 ? advancedInput.multipart.map((item) => {
      const row = object(item);
      const checked = rowsOf([{ key: row.key, value: row.value ?? "", enabled: row.enabled }], "body")[0];
      return row.value === undefined ? { key: checked.key, ...(checked.enabled === false && { enabled: false }) } : checked;
    }) : undefined,
    text: advancedInput.text === undefined ? undefined : object(advancedInput.text),
  };
  if (advancedInput?.multipart !== undefined && !additional?.multipart) throw new WorkspaceInputError("Use at most 100 multipart fields.", "body");
  if (additional) {
    for (const { value } of additional.cookies) remember(value);
    for (const row of [...additional.path, ...additional.form, ...(additional.multipart ?? [])]) {
      if (!("value" in row) || typeof row.value !== "string") continue;
      if (sensitive(row.key)) remember(row.value);
      mapCredentialText(row.value, sensitive, (credential) => { remember(credential); return credential; });
    }
    for (const mode of ["text", "xml", "html"] as const) {
      const value = additional.text?.[mode];
      if (value === undefined) continue;
      if (typeof value !== "string" || value.length > WORKSPACE_BODY_LIMIT || value.includes("\0") || !value.isWellFormed()) {
        throw new WorkspaceInputError("Keep each body draft within 64 KiB and remove invalid characters.", "body");
      }
      mapCredentialText(value, sensitive, (credential) => { remember(credential); return credential; });
    }
  }

  const bodyText = config.bodyText;
  if (bodyText !== undefined && (typeof bodyText !== "string" || bodyText.length > WORKSPACE_BODY_LIMIT || bodyText.includes("\0") || !bodyText.isWellFormed())) {
    throw new WorkspaceInputError("The draft body is too large or contains invalid text characters.", "body");
  }
  let rawBody = bodyText === undefined ? config.body : undefined;
  let unsafeUnfinishedBody = false;
  let cleanAuthoredBody: ReturnType<typeof scanAuthoredJson> | undefined;
  if (bodyText?.trim()) {
    try { rawBody = JSON.parse(bodyText); }
    catch { unsafeUnfinishedBody = unfinishedBodyHasCredentials(bodyText, sensitive, remember); }
    if (rawBody !== undefined) cleanAuthoredBody = scanAuthoredJson(bodyText, sensitive, remember);
  }
  let nodes = 0;
  function inspectBody(value: unknown, depth = 0) {
    if (++nodes > 5000 || depth > 24) throw new WorkspaceInputError("The request body is too large or deeply nested to save.", "body");
    if (Array.isArray(value)) for (const item of value) inspectBody(item, depth + 1);
    else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(object(value))) {
        if (sensitive(key)) remember(child);
        inspectBody(child, depth + 1);
      }
    }
  }
  inspectBody(rawBody);

  function cleanBody(value: unknown, key?: string): JsonValue {
    if (key && sensitive(key) && (typeof value !== "string" || !safeCredentialReference.test(value))) { needsSecrets = true; return ""; }
    if (typeof value === "string") return cleanText(value);
    if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
    if (Array.isArray(value)) return value.map((item) => cleanBody(item));
    return Object.fromEntries(Object.entries(object(value)).map(([key, child]) => [key, cleanBody(child, key)]));
  }
  function cleanText(value: string) {
    if (safeCredentialReference.test(value)) return value;
    // Mask exact copies, and recognizable inline copies of sufficiently long credential values.
    if (secrets.has(value) || [...secrets].some((secret) => secret.length >= 8 && value.includes(secret))) {
      needsSecrets = true;
      return "";
    }
    return value;
  }
  function cleanRows(items: RequestRow[], all = false) {
    return items.map((row) => {
      if ((all || sensitive(row.key)) && row.value && !safeCredentialReference.test(row.value)) { needsSecrets = true; return { ...row, value: "" }; }
      return { ...row, value: cleanText(row.value) };
    });
  }

  if (secrets.size) {
    const decodedPath = path.replace(/(?:%[\da-f]{2})+/gi, (part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    if ([...secrets].some((secret) => [path, decodedPath].some((address) =>
      address.split("/").includes(secret) || (secret.length >= 8 && address.includes(secret))))) {
      throw new WorkspaceInputError("Remove the credential from the URL path before saving.", "url");
    }
  }
  const safeQuery = cleanRows(urlQuery);
  const url = queryStart < 0 ? path : path + "?" + urlQuery.map(({ part, rawKey, value }, i) =>
    value === safeQuery[i].value ? part : rawKey + "=" + encodeURIComponent(safeQuery[i].value)).join("&");
  const body = bodyText !== undefined || rawBody === undefined ? undefined : cleanBody(rawBody);
  let safeBodyText = bodyText;
  if (bodyText !== undefined) {
    if (unsafeUnfinishedBody) { needsSecrets = true; safeBodyText = ""; }
    else safeBodyText = cleanAuthoredBody ? cleanAuthoredBody(cleanText) : cleanText(bodyText);
    if (safeBodyText !== bodyText) needsSecrets = true;
  }
  const safeHeaders = cleanRows(headers);
  const safeQueries = cleanRows(queries);
  let advanced: AdvancedDraft | undefined;
  if (advancedInput && additional) {
    const mode = advancedInput.mode === undefined ? undefined : bodyModes.find(({ value }) => value === advancedInput.mode)?.value;
    if (advancedInput.mode !== undefined && !mode) throw new WorkspaceInputError("Choose a supported body format.", "body");
    const text: AdvancedDraft["text"] = {};
    for (const kind of ["text", "xml", "html"] as const) {
      const value = additional.text?.[kind];
      if (typeof value !== "string") continue;
      text[kind] = cleanText(mapCredentialText(value, sensitive, (credential) => {
        if (!credential || safeCredentialReference.test(credential)) return credential;
        needsSecrets = true;
        return "";
      }));
    }
    advanced = { ...(mode && { mode }), ...(Object.keys(text).length && { text }),
      path: cleanRows(additional.path), cookies: cleanRows(additional.cookies, true), form: cleanRows(additional.form),
      ...(additional.multipart && { multipart: additional.multipart.map((row) => "value" in row ? cleanRows([row])[0] : row) }),
      ...(advancedInput.binary !== undefined && { binary: {} }) };
  }
  const result = { method, url, timeoutMs, config: { headers: safeHeaders, queries: safeQueries, auth, needsSecrets,
    ...(maxRedirects !== undefined && { maxRedirects }),
    ...(advanced && { advanced }), ...(safeBodyText !== undefined ? { bodyText: safeBodyText } : body === undefined ? {} : { body }) } };
  if (new TextEncoder().encode(JSON.stringify(result)).length > WORKSPACE_BODY_LIMIT - 1024) throw new WorkspaceInputError("The saved request is too large.");
  return result;
}

export function editorValues(draft: SavedDraft) {
  return {
    method: draft.method, url: draft.url, timeout: String(draft.timeoutMs),
    headers: draft.config.headers.map((row, id) => ({ ...row, id })),
    queries: draft.config.queries.map((row, id) => ({ ...row, id })),
    bodyText: draft.config.bodyText ?? (draft.config.body === undefined ? "" : JSON.stringify(draft.config.body, null, 2)),
    ...(draft.config.advanced && { advanced: draft.config.advanced }),
    ...(draft.config.maxRedirects !== undefined && { maxRedirects: draft.config.maxRedirects }),
    auth: { username: "", value: "", name: "", location: "header" as const, ...draft.config.auth },
  };
}

export function savedRequestContent({ method, url, timeoutMs, config }: SavedRequest): SavedDraft | undefined {
  return method !== null && url !== null && timeoutMs !== null && config !== null ? { method, url, timeoutMs, config } : undefined;
}
