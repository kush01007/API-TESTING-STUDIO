/** Purpose: Defines and validates the browser-safe representation of a saved request. */

import type { JsonValue, RequestAuth } from "@/engine/types/request.types";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS, MAX_TIMEOUT_MS } from "@/features/playground/playground-config";
import { parseRequestTemplate, safeCredentialReference } from "./request-template";

export type RequestMethod = (typeof HTTP_METHODS)[number];
export type RequestRow = { key: string; value: string };
export type SavedAuth = ({ type: "none" | "basic" | "bearer" } | Pick<Extract<RequestAuth, { type: "api-key" }>, "type" | "location" | "name">) & { username?: string; value?: string };
export type SavedConfig = { headers: RequestRow[]; queries: RequestRow[]; auth: SavedAuth; body?: JsonValue; needsSecrets: boolean };
export type SavedDraft = { method: RequestMethod; url: string; timeoutMs: number; config: SavedConfig };
export type RequestSummary = { id: string; name: string; method: RequestMethod | null; incomplete?: boolean; pending?: boolean };
export type SavedRequest = { id: string; name: string; collectionId: string | null; revision: string; method: RequestMethod | null;
  url: string | null; timeoutMs: number | null; config: SavedConfig | null; incomplete?: boolean };
export type CollectionSummary = { id: string; name: string; parentCollectionId: string | null; children: CollectionSummary[]; requests: RequestSummary[]; pending?: boolean };
export type ProjectSummary = { id: string; name: string; description: string; requests: RequestSummary[]; collections: CollectionSummary[] };
export const WORKSPACE_BODY_LIMIT = 64 * 1024;

export class WorkspaceInputError extends Error {}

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

function rowsOf(value: unknown, kind: "headers" | "queries"): RequestRow[] {
  if (!Array.isArray(value) || value.length > 100) throw new WorkspaceInputError("Use at most 100 headers and 100 query rows.");
  return value.flatMap((item) => {
    const { key, value } = object(item);
    if (typeof key !== "string" || key.length > 256 || typeof value !== "string" || value.length > 8192 || key.includes("\0") || value.includes("\0")) {
      throw new WorkspaceInputError("Header and query rows need valid names and text values.");
    }
    const trimmed = key.trim();
    if (!trimmed && !value) return [];
    if (!trimmed) throw new WorkspaceInputError("Each header and query value needs a name.");
    if (kind === "headers") {
      try { new Headers([[trimmed, value]]); }
      catch { throw new WorkspaceInputError("A request header has an invalid name or value."); }
    }
    return [{ key: trimmed, value }];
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
      name.trim() && name.length <= 128 && !/[\u0000-\u001f\u007f]/.test(name)) {
    if (location === "header") {
      try { new Headers([[name, "example"]]); }
      catch { throw new WorkspaceInputError("Enter a valid API key header name."); }
    }
    return { type, location, name, ...safe };
  }
  throw new WorkspaceInputError("Choose a supported authentication scheme and supply the API key name if needed.");
}

/** Uses an allowlist for Auth and removes recognizable credentials from the rest of the draft. */
export function savedDraft(value: unknown): SavedDraft {
  const input = object(value);
  const method = HTTP_METHODS.find((method) => method === input.method);
  if (!method) throw new WorkspaceInputError("Choose a supported HTTP method.");
  let parsed: ReturnType<typeof parseRequestTemplate>;
  try {
    if (typeof input.url !== "string" || input.url.length > 4096) throw new Error();
    parsed = parseRequestTemplate(input.url);
    if (parsed.href().length > 4096) throw new Error();
  } catch { throw new WorkspaceInputError("Enter an absolute HTTP or HTTPS URL, or a URL template without login credentials."); }
  const { url, restore } = parsed;

  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new WorkspaceInputError(`Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`);
  }
  const config = object(input.config);
  const headers = rowsOf(config.headers, "headers");
  const queries = rowsOf(config.queries, "queries");
  const authInput = object(config.auth);
  const auth = authOf(authInput);
  const secrets = new Set<string>();
  let needsSecrets = (auth.type !== "none" && (!auth.value || (auth.type === "basic" && !auth.username))) || config.needsSecrets === true;
  const sensitive = (key: string) => sensitiveName.test(key) || (auth.type === "api-key" && key.toLowerCase() === auth.name.toLowerCase());
  function remember(value: unknown) {
    if (typeof value !== "string" || !value.trim() || safeCredentialReference.test(value)) return;
    secrets.add(value);
    const credential = /^(?:Basic|Bearer)\s+(\S+)/i.exec(value)?.[1];
    if (credential) secrets.add(credential);
  }
  for (const key of ["token", "username", "password", "value"]) remember(authInput[key]);
  for (const { key, value } of [...headers, ...queries]) if (sensitive(key)) remember(value);
  for (const [key, value] of url.searchParams) if (sensitive(key)) remember(restore(value));

  const rawBody = method === "GET" || method === "HEAD" ? undefined : config.body;
  let nodes = 0;
  function inspectBody(value: unknown, depth = 0) {
    if (++nodes > 5000 || depth > 24) throw new WorkspaceInputError("The request body is too large or deeply nested to save.");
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
  function cleanRows(items: RequestRow[]) {
    return items.map(({ key, value }) => {
      if (sensitive(key) && !safeCredentialReference.test(restore(value))) { needsSecrets = true; return { key, value: "" }; }
      return { key, value: cleanText(value) };
    });
  }

  if (secrets.size) {
    let path = parsed.href().split(/[?#]/, 1)[0];
    try { path = decodeURIComponent(path); } catch { /* The URL parser already validated the address. */ }
    if ([...secrets].some((secret) => path.split("/").includes(secret) || (secret.length >= 8 && path.includes(secret)))) {
      throw new WorkspaceInputError("Remove the credential from the URL path before saving.");
    }
  }
  const originalQuery = Array.from(url.searchParams, ([key, value]) => ({ key, value }));
  const safeQuery = cleanRows(originalQuery);
  if (safeQuery.some(({ value }, i) => value !== originalQuery[i].value)) {
    url.search = new URLSearchParams(safeQuery.map(({ key, value }) => [key, value])).toString();
  }
  url.hash = "";
  const body = rawBody === undefined ? undefined : cleanBody(rawBody);
  const safeHeaders = cleanRows(headers);
  const safeQueries = cleanRows(queries);
  const result = { method, url: parsed.href(), timeoutMs, config: { headers: safeHeaders, queries: safeQueries, auth, needsSecrets, ...(body === undefined ? {} : { body }) } };
  if (new TextEncoder().encode(JSON.stringify(result)).length > WORKSPACE_BODY_LIMIT - 1024) throw new WorkspaceInputError("The saved request is too large.");
  return result;
}

export function editorValues(draft: SavedDraft) {
  return {
    method: draft.method, url: draft.url, timeout: String(draft.timeoutMs),
    headers: draft.config.headers.map((row, id) => ({ ...row, id })),
    queries: draft.config.queries.map((row, id) => ({ ...row, id })),
    bodyText: draft.config.body === undefined ? "" : JSON.stringify(draft.config.body, null, 2),
    auth: { username: "", value: "", name: "", location: "header" as const, ...draft.config.auth },
  };
}
