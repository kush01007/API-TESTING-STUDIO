/** Purpose: Converts discovered contracts into editable request drafts and deterministic test suggestions. */

import { generateTests, type FieldRules } from "@/engine/generator/testGenerator";
import type { Endpoint, Field } from "@/engine/discovery/source";
import type { JsonValue } from "@/engine/types/request.types";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS } from "@/features/playground/playground-config";
import { buildRequestDraft } from "@/features/playground/request-draft";
import { editorValues, nameOf, savedDraft, WorkspaceInputError, sensitiveName } from "./workspace-data";
import { pathParameters } from "./path-template";
import { parseRequestTemplate } from "./request-template";

export type Review = { endpoint: Endpoint; name: string; path: string; query: string; params: Record<string, string>; queryValues: Record<string, string>;
  body: string; status: string; invalid: string; missing: string; bearer: string; copy?: boolean; tests?: boolean };
export type SourceChange = { key: string; status: "Added" | "Modified" | "Unchanged" | "Removed"; request?: string; suites: string[]; previous?: string };
export const identity = (endpoint: Pick<Endpoint, "method" | "path">) => endpoint.method + " " + endpoint.path;
export const fingerprint = (endpoint: Endpoint) => JSON.stringify([endpoint.fields, endpoint.query, endpoint.auth, endpoint.middleware, endpoint.statuses, endpoint.response]);

function sample(field: Field): JsonValue {
  if (field.email) return "user@example.test";
  if (field.type === "number") return field.min ?? Math.min(1, field.max ?? 1);
  if (field.type === "boolean") return true;
  if (field.type === "object") return {};
  const length = Math.max(0, Math.min(256, field.min ?? Math.min(1, field.max ?? 1)));
  if (field.type === "array") return Array.from({ length }, () => null);
  return "x".repeat(length);
}

export function reviewOf(endpoint: Endpoint): Review {
  const fields = endpoint.fields.filter(({ name }) => !sensitiveName.test(name));
  const status = endpoint.statuses.filter((code) => code >= 200 && code < 300);
  return { endpoint, name: identity(endpoint).slice(0, 100), path: endpoint.path, query: endpoint.query.join(", "),
    params: {}, queryValues: {}, body: fields.length && !["GET", "HEAD"].includes(endpoint.method) ? JSON.stringify(Object.fromEntries(fields.map((f) => [f.name, sample(f)])), null, 2) : "",
    status: status.length === 1 ? String(status[0]) : "", invalid: "", missing: "", bearer: "" };
}

export function nativeDraft(review: Review, base: string) {
  const path = review.path.trim();
  if (!/^\/[\w./{}:-]*$/.test(path) || path.includes("//") || path.split("/").some((segment) => segment === "." || segment === "..") ||
    /[{}]/.test(path.replace(/\{[A-Za-z_][\w.-]*\}/g, ""))) throw new WorkspaceInputError("Enter a relative endpoint path with named parameters.");
  const root = base.trim().replace(/\/+$/, "");
  if (!/^(https?:\/\/[^/?#\s@]+|\{\{[A-Za-z_]\w*\}\})(?:\/[\w.-]+)*$/i.test(root) || /\/\.{1,2}(?:\/|$)/.test(root)) throw new WorkspaceInputError("Use an HTTP(S) base URL or a variable such as {{baseUrl}}.");
  const url = root + path;
  try { parseRequestTemplate(url); } catch { throw new WorkspaceInputError("Check the base URL and route."); }
  const method = HTTP_METHODS.find((v) => v === review.endpoint.method);
  const params = pathParameters(url);
  const query = [...new Set(review.query.split(",").map((item) => item.trim()).filter(Boolean))];
  if (!method || params.length > 24 || query.length > 24 || [...params, ...query].some((key) => !/^[\w.-]{1,80}$/.test(key) || sensitiveName.test(key))) throw new WorkspaceInputError("Check the method and parameter names. Configure credentials through Auth.");
  if (review.bearer && !/^\{\{[A-Za-z_]\w*\}\}$/.test(review.bearer)) throw new WorkspaceInputError("Use an environment reference for bearer authentication.");
  let body;
  try { body = review.body.trim() ? JSON.parse(review.body) : undefined; } catch { throw new WorkspaceInputError("Enter a valid JSON request body."); }
  if (body !== undefined && ["GET", "HEAD"].includes(method)) throw new WorkspaceInputError("Remove the body for this method.");
  const draft = savedDraft({ method, url, timeoutMs: DEFAULT_TIMEOUT_MS, config: {
    headers: [], queries: query.map((key) => ({ key, value: review.queryValues[key] ?? "", enabled: !!review.queryValues[key] })), body,
    advanced: { path: params.map((key) => ({ key, value: review.params[key] ?? "" })), form: [], cookies: [] },
    auth: review.bearer ? { type: "bearer", value: review.bearer } : { type: "none" },
  } });
  return { draft, name: nameOf(review.name) };
}

export function suggestedCases(review: Review, base: string) {
  const request = buildRequestDraft(editorValues(nativeDraft(review, base).draft));
  const status = Number(review.status), invalid = Number(review.invalid), missing = Number(review.missing);
  if (status < 200 || status > 299 || !Number.isInteger(status) || ![review.invalid, review.missing].every((value) => !value.trim() || /^[45]\d\d$/.test(value))) throw new WorkspaceInputError("Choose a 2xx success status and optional 4xx or 5xx failure statuses.");
  if (missing && !request.auth) throw new WorkspaceInputError("Set a bearer reference before testing missing credentials.");
  const rules: Record<string, FieldRules> = Object.create(null);
  for (const field of review.endpoint.fields) {
    if (sensitiveName.test(field.name) || !invalid) continue;
    const bound = (value?: number) => value !== undefined && Math.abs(value) <= 256 ? { value, atStatus: status, outsideStatus: invalid } : undefined;
    rules[field.name] = { requiredStatus: field.required ? invalid : undefined, type: field.type ? { expected: field.type, invalidStatus: invalid } : undefined,
      format: field.email ? { pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, invalidValue: "invalid", invalidStatus: invalid } : undefined,
      bounds: { min: bound(field.min), max: bound(field.max) } };
  }
  const tests = generateTests(request, status, rules, missing && request.auth ? { missingStatus: missing } : undefined);
  for (const field of review.endpoint.response.slice(0, 10)) if (field.type && field.required) {
    tests[0].assertions = [...tests[0].assertions, { type: "type", path: [field.name], expected: field.type }];
  }
  if (tests.length > 25) throw new WorkspaceInputError("The selected rules exceed 25 cases. Narrow the input fields or omit the invalid status.");
  return tests;
}
