/** Purpose: Validates and serializes real request editor drafts in both workspace shells. */

import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import { encodeQueryValue } from "@/engine/chaining/variableResolver";
import { parseRequestTemplate } from "@/features/workspace/request-template";
import { savedDraft, type RequestMethod, type RequestRow } from "@/features/workspace/workspace-data";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, SANDBOX_ORIGIN } from "./playground-config";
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

export type DraftField = "url" | "params" | "headers" | "body" | "auth" | "timeout";
export class RequestDraftError extends Error {
  constructor(readonly field: DraftField, message: string) { super(message); }
}

export function withQueryParameters(url: string, queries: DraftRow[]): string {
  const address = url.trim();
  const fragment = address.indexOf("#");
  const main = fragment < 0 ? address : address.slice(0, fragment);
  const query = queries.filter(({ key }) => key.trim()).map(({ key, value }) => {
    if (key.includes("{{")) throw new RequestDraftError("params", "Use variables in query values rather than names.");
    return `${encodeURIComponent(key.trim())}=${encodeQueryValue(value)}`;
  }).join("&");
  return query ? `${main}${main.includes("?") ? "&" : "?"}${query}${fragment < 0 ? "" : address.slice(fragment)}` : address;
}

export function buildRequestDraft(draft: RequestDraft): HttpRequest {
  let target: string;
  try { target = parseRequestTemplate(draft.url).href(); }
  catch { throw new RequestDraftError("url", "Enter a valid absolute API URL or URL template."); }
  if (draft.queries.some(({ key, value }) => !key.trim() && value)) throw new RequestDraftError("params", "Each query value needs a name.");
  if (draft.headers.some(({ key, value }) => !key.trim() && value)) throw new RequestDraftError("headers", "Each header value needs a name.");
  target = withQueryParameters(target, draft.queries);
  const timeoutMs = Number(draft.timeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new RequestDraftError("timeout", `Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`);
  }
  let body: JsonValue | undefined;
  if (draft.method !== "GET" && draft.method !== "HEAD" && draft.bodyText.trim()) {
    try { body = parseJson(draft.bodyText) as JsonValue; }
    catch { throw new RequestDraftError("body", "Enter valid JSON with finite numbers, or clear the request body."); }
  }
  const headers = new Headers();
  try {
    for (const row of draft.headers) if (row.key.trim()) headers.append(row.key.trim(), row.value);
  } catch { throw new RequestDraftError("headers", "A request header has an invalid name or value."); }
  return { method: draft.method, url: target, timeoutMs, headers: Object.fromEntries(headers), body, auth: requestAuth(draft.auth) };
}

export function serializeRequestDraft(draft: RequestDraft) {
  const config = buildRequestDraft(draft);
  return savedDraft({ method: draft.method, url: draft.url, timeoutMs: config.timeoutMs,
    config: { headers: draft.headers, queries: draft.queries, body: config.body, auth: draft.auth } });
}
