/** Purpose: Validates and serializes real request editor drafts in both workspace shells. */

import type { FormField, HttpRequest, JsonValue, WirePayload } from "@/engine/types/request.types";
import { encodeQueryValue } from "@/engine/chaining/variableResolver";
import { bodyContentType, checkedCookies, checkedPayload } from "@/engine/executor/requestPayload";
import { parseRequestTemplate } from "@/features/workspace/request-template";
import { applyPathParameters, pathParameters } from "@/features/workspace/path-template";
import { filePlaceholders, type AdvancedDraft } from "@/features/workspace/advanced-draft";
import { savedDraft, sensitiveName, WorkspaceInputError, type DraftField, type RequestMethod, type RequestRow } from "@/features/workspace/workspace-data";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, SANDBOX_ORIGIN, supportsRequestBody } from "./playground-config";
import { emptyAuth, requestAuth, parseJson, type AuthDraft } from "./request-draft-values";

export type DraftRow = RequestRow & { id: number };
export type RequestDraft = {
  method: RequestMethod; url: string; timeout: string; headers: DraftRow[]; queries: DraftRow[]; bodyText: string; auth: AuthDraft;
  advanced?: AdvancedDraft; maxRedirects?: number;
};
export const registrationUrl = `${SANDBOX_ORIGIN}/api/register`;
export const exampleBody = JSON.stringify({ email: "dev@example.test", password: "example-password" }, null, 2);

export function newRequestDraft(): RequestDraft {
  return { method: "GET", url: "", timeout: String(DEFAULT_TIMEOUT_MS), headers: [], queries: [], bodyText: "", auth: emptyAuth };
}

export type { DraftField } from "@/features/workspace/workspace-data";
export class RequestDraftError extends Error {
  constructor(readonly field: DraftField, message: string) { super(message); }
}

function queryParameters(queries: DraftRow[]): string {
  if (queries.some(({ key, value, enabled }) => enabled !== false && !key.trim() && value)) throw new RequestDraftError("params", "Each query value needs a name.");
  return queries.filter(({ key, enabled }) => enabled !== false && key.trim()).map(({ key, value }) => {
    if (key.includes("{{")) throw new RequestDraftError("params", "Use variables in query values rather than names.");
    try { return `${encodeURIComponent(key.trim())}=${encodeQueryValue(value)}`; }
    catch (error) { throw new RequestDraftError("params", error instanceof URIError
      ? "Remove invalid characters from the query parameters." : "Use {{variableName}} for query parameter substitutions."); }
  }).join("&");
}

export function withQueryParameters(url: string, queries: DraftRow[]): string {
  const address = url.trim();
  const fragment = address.indexOf("#");
  const main = fragment < 0 ? address : address.slice(0, fragment);
  const query = queryParameters(queries);
  return query ? `${main}${main.includes("?") ? "&" : "?"}${query}${fragment < 0 ? "" : address.slice(fragment)}` : address;
}

function timeoutValue(timeout: string) {
  const timeoutMs = Number(timeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new RequestDraftError("timeout", `Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`);
  }
  return timeoutMs;
}

function bodyValue(draft: RequestDraft): JsonValue | undefined {
  if (!supportsRequestBody(draft.method) || !draft.bodyText.trim() || draft.advanced?.mode && draft.advanced.mode !== "json") return undefined;
  try { return parseJson(draft.bodyText) as JsonValue; }
  catch { throw new RequestDraftError("body", "Enter valid JSON with finite numbers, or clear the request body."); }
}

function advancedBody(draft: RequestDraft): WirePayload | undefined {
  if (!supportsRequestBody(draft.method)) return undefined;
  const advanced = draft.advanced;
  if (!advanced) return undefined;
  try {
    switch (advanced.mode) {
      case "text": case "xml": case "html": return checkedPayload({ kind: advanced.mode, text: advanced.text?.[advanced.mode] ?? "" });
      case "form": return checkedPayload({ kind: "form", fields: (advanced.form ?? []).filter((row) => row.enabled !== false && (row.key || row.value)) });
      case "multipart": return checkedPayload({ kind: "multipart", parts: (advanced.multipart ?? []).filter((row) => row.enabled !== false).map((row) => {
        if ("value" in row) return row;
        if (!row.file) throw new Error("Select the multipart file again before sending.");
        return { key: row.key, file: row.file };
      }) });
      case "binary":
        if (!advanced.binary?.file) throw new Error("Select a binary file before sending.");
        return checkedPayload({ kind: "binary", file: advanced.binary.file });
    }
  } catch (error) { throw new RequestDraftError("body", error instanceof Error ? error.message : "Invalid request body."); }
}

/** Builds the execution input while preserving the URL spelling for server validation. */
export function buildRequestDraft(draft: RequestDraft): HttpRequest {
  let address = draft.url;
  try {
    if (pathParameters(address).some((name) => sensitiveName.test(name))) throw new Error("Keep credentials out of URL path parameters. Use Auth or a request header.");
    address = applyPathParameters(address, draft.advanced?.path ?? []);
  }
  catch (error) { throw new RequestDraftError("path", error instanceof Error ? error.message : "Invalid path parameters."); }
  try { parseRequestTemplate(address); }
  catch { throw new RequestDraftError("url", "Enter a valid absolute API URL or URL template."); }
  const url = withQueryParameters(address, draft.queries);
  if (draft.headers.some(({ key, value, enabled }) => enabled !== false && !key.trim() && value)) throw new RequestDraftError("headers", "Each header value needs a name.");
  const headers = new Headers();
  try {
    for (const row of draft.headers) if (row.enabled !== false && row.key.trim()) headers.append(row.key.trim(), row.value);
  } catch { throw new RequestDraftError("headers", "A request header has an invalid name or value."); }
  let cookies: FormField[] | undefined = undefined;
  try {
    cookies = checkedCookies(draft.advanced?.cookies?.filter((row) => row.enabled !== false && (row.key || row.value)), false);
    if (cookies?.length && headers.has("cookie")) throw new Error("Remove the Cookie header or disable the cookie rows.");
  } catch (error) { throw new RequestDraftError("cookies", error instanceof Error ? error.message : "Invalid request cookies."); }
  const payload = advancedBody(draft);
  const config = { method: draft.method, url, timeoutMs: timeoutValue(draft.timeout), headers: Object.fromEntries(headers),
    ...(draft.maxRedirects && { maxRedirects: draft.maxRedirects }),
    body: bodyValue(draft), auth: requestAuth(draft.auth), ...(payload && { payload }), ...(cookies?.length && { cookies }) };
  try { bodyContentType(config, new Headers(headers)); }
  catch (error) { throw new RequestDraftError("headers", error instanceof Error ? error.message : "Invalid Content-Type."); }
  return config;
}

/** Persists document text, including unfinished edits that cannot be executed yet. */
export function serializeRequestDraft(draft: RequestDraft) {
  try {
    return savedDraft({ method: draft.method, url: draft.url, timeoutMs: timeoutValue(draft.timeout),
      config: { headers: draft.headers, queries: draft.queries, bodyText: draft.bodyText, auth: draft.auth,
        ...(draft.maxRedirects !== undefined && { maxRedirects: draft.maxRedirects }),
        ...(draft.advanced && { advanced: filePlaceholders(draft.advanced) }) } });
  } catch (error) {
    if (error instanceof WorkspaceInputError && error.field) throw new RequestDraftError(error.field, error.message);
    throw error;
  }
}
