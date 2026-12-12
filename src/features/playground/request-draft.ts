/** Purpose: Validates and serializes real request editor drafts in both workspace shells. */

import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import { encodeQueryValue } from "@/engine/chaining/variableResolver";
import { parseRequestTemplate } from "@/features/workspace/request-template";
import { savedDraft, WorkspaceInputError, type DraftField, type RequestMethod, type RequestRow } from "@/features/workspace/workspace-data";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, SANDBOX_ORIGIN, supportsRequestBody } from "./playground-config";
import { emptyAuth, requestAuth, type AuthDraft } from "./playground-auth";
import { parseJson } from "./workspace-code";

export type DraftRow = RequestRow & { id: number };
export type RequestDraft = {
  method: RequestMethod; url: string; timeout: string; headers: DraftRow[]; queries: DraftRow[]; bodyText: string; auth: AuthDraft;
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
  if (queries.some(({ key, value }) => !key.trim() && value)) throw new RequestDraftError("params", "Each query value needs a name.");
  return queries.filter(({ key }) => key.trim()).map(({ key, value }) => {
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
  if (!supportsRequestBody(draft.method) || !draft.bodyText.trim()) return undefined;
  try { return parseJson(draft.bodyText) as JsonValue; }
  catch { throw new RequestDraftError("body", "Enter valid JSON with finite numbers, or clear the request body."); }
}

/** Builds the execution input. The server resolves variables and validates the final sandbox URL. */
export function buildRequestDraft(draft: RequestDraft): HttpRequest {
  let template: string;
  try { template = parseRequestTemplate(draft.url).href(); }
  catch { throw new RequestDraftError("url", "Enter a valid absolute API URL or URL template."); }
  const url = withQueryParameters(template, draft.queries);
  if (draft.headers.some(({ key, value }) => !key.trim() && value)) throw new RequestDraftError("headers", "Each header value needs a name.");
  const headers = new Headers();
  try {
    for (const row of draft.headers) if (row.key.trim()) headers.append(row.key.trim(), row.value);
  } catch { throw new RequestDraftError("headers", "A request header has an invalid name or value."); }
  return { method: draft.method, url, timeoutMs: timeoutValue(draft.timeout), headers: Object.fromEntries(headers),
    body: bodyValue(draft), auth: requestAuth(draft.auth) };
}

/** Persists document text, including unfinished edits that cannot be executed yet. */
export function serializeRequestDraft(draft: RequestDraft) {
  try {
    return savedDraft({ method: draft.method, url: draft.url, timeoutMs: timeoutValue(draft.timeout),
      config: { headers: draft.headers, queries: draft.queries, bodyText: draft.bodyText, auth: draft.auth } });
  } catch (error) {
    if (error instanceof WorkspaceInputError && error.field) throw new RequestDraftError(error.field, error.message);
    throw error;
  }
}
