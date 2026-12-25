/** Purpose: Extracts API contract evidence and minimizes untrusted context before provider dispatch. */

import { importOperations } from "@/lib/imports/openApiMapping";
import { importedRequestValues } from "@/lib/imports/imported-request-values";
import { parseCurl } from "@/lib/imports/curl-source";
import { HTTP_METHODS } from "@/features/playground/playground-config";
import type { HttpRequest, RequestAuth } from "@/engine/types/request.types";
import { object, sensitiveName, WorkspaceInputError, type RequestMethod } from "@/features/workspace/workspace-data";
import { safeCredentialReference } from "@/features/workspace/request-template";
import { maxAiSourceBytes } from "./test-draft";

const markers = /\b(?:sk-(?:or-v1-)?[\w-]{12,}|studio_ci_[\w-]{10,}|gh[pousr]_[\w-]{12,}|AKIA[A-Z0-9]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|[a-f\d]{32,})\b/gi;
const emails = /[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi;
const keyValue = /(["']?[\w-]*(?:password|passwd|credentials?|secret|token|cookie|api[-_]?key|session(?:id)?|authorization)["']?\s*(?:=|:)\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;}]+)/gi;
export function redactText(text: string) {
  return text.replace(/-----BEGIN[^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END[^\r\n]*PRIVATE KEY-----|$)/gi, "[redacted]")
    .replace(keyValue, "$1[redacted]").replace(/\b(?:Bearer|Basic)\s+[\w+/.=-]{8,}/gi, "[credential]")
    .replace(markers, "[redacted]").replace(emails, "[email]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url]");
}

export function boundedText(value: unknown, bytes = maxAiSourceBytes) {
  if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value) > bytes || !value.isWellFormed()) {
    throw new WorkspaceInputError(`Supply text up to ${bytes} bytes.`);
  }
  return value;
}

export function shape(value: unknown, depth = 0, budget = { nodes: 240 }): unknown {
  if (depth > 7 || --budget.nodes < 0) return "omitted";
  if (Array.isArray(value)) return { type: "array", items: value.length ? shape(value[0], depth + 1, budget) : "unknown" };
  if (value === null) return "null";
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 24)
    .filter(([key]) => /^[\w.-]{1,64}$/.test(key) && !sensitiveName.test(key) && redactText(key) === key)
    .map(([key, child]) => [key, shape(child, depth + 1, budget)]));
  return typeof value;
}

const constraintKeys = new Set(["type", "required", "properties", "items", "additionalProperties", "minLength", "maxLength", "minItems",
  "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "format", "nullable", "oneOf", "anyOf", "allOf"]);
export function schemaEvidence(value: unknown, depth = 0, budget = { nodes: 350 }): unknown {
  if (depth > 8 || --budget.nodes < 0) return undefined;
  if (Array.isArray(value)) return value.slice(0, 24).map((child) => schemaEvidence(child, depth + 1, budget));
  if (typeof value === "string") return /^[\w.-]{1,64}$/.test(value) && !sensitiveName.test(value) && redactText(value) === value ? value : undefined;
  if (typeof value === "boolean" || typeof value === "number") return Number.isFinite(value) || typeof value === "boolean" ? value : undefined;
  if (!value || typeof value !== "object") return undefined;
  return Object.fromEntries(Object.entries(value).filter(([key]) => constraintKeys.has(key)).map(([key, child]) => [key,
    key === "properties" && child && typeof child === "object" ? Object.fromEntries(Object.entries(child).slice(0, 28)
      .filter(([name]) => /^[\w.-]{1,64}$/.test(name) && !sensitiveName.test(name) && redactText(name) === name)
      .map(([name, schema]) => [name, schemaEvidence(schema, depth + 1, budget)])) : schemaEvidence(child, depth + 1, budget)]));
}

export function schemaSource(text: string) {
  try {
    const value = JSON.parse(text);
    if (typeof value !== "boolean" && (!value || Array.isArray(value) || typeof value !== "object")) throw new Error();
    return schemaEvidence(value);
  } catch { throw new WorkspaceInputError("Enter a JSON Schema object or boolean."); }
}

export function languageOf(text: string, filename = "") {
  if (/\.py$/i.test(filename) || /\b(?:FastAPI|Flask|rest_framework)\b|^\s*def\s+\w+/im.test(text)) return "Python";
  if (/\.cs$/i.test(filename) || /\b(?:HttpGet|ControllerBase)\b/i.test(text)) return "C#";
  if (/\.java$/i.test(filename) || /\b(?:RestController|GetMapping)\b/i.test(text)) return "Java";
  if (/\.php$/i.test(filename) || /<\?php|Route::/i.test(text)) return "PHP";
  if (/\.go$/i.test(filename) || /\b(?:package main|net\/http)\b/i.test(text)) return "Go";
  return /\.[cm]?[jt]sx?$/i.test(filename) || /\b(?:export|express|fastify|nestjs|require|app\.(?:get|post|put|delete))\b/i.test(text)
    ? "JavaScript / TypeScript" : "Other";
}

export function sourceEvidence(text: string) {
  return redactText(text).replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).slice(0, 550).map((line, index) => {
    // Retain simple route and field names. Strip quoted examples, arbitrary messages and template literals.
    const safe = line.replace(/`[^`]*`/g, "`[text]`").replace(/(["'])(.*?)\1/g, (_match, quote: string, value: string) =>
      (/^\/[a-zA-Z0-9_:/{}.-]*$/.test(value) && !/\d{4,}|[a-f0-9]{12,}/i.test(value) ||
        /^[A-Za-z_][\w-]{0,45}$/.test(value) && !sensitiveName.test(value) && !/\d{3,}|[a-f\d]{16,}/i.test(value))
        ? quote + value + quote : quote + "[text]" + quote);
    return safe.trim() ? `${index + 1}: ${safe.slice(0, 350)}` : "";
  }).filter(Boolean).join("\n").slice(0, 22_000);
}

export function baseUrlOf(value: unknown) {
  if (typeof value === "string" && /^\{\{[A-Za-z_]\w{0,63}\}\}$/.test(value)) return value;
  try {
    const url = new URL(boundedText(value, 2048));
    if (!/^https?:$/.test(url.protocol) || url.search || url.hash || url.username || url.password) throw new Error();
    return url.href.replace(/\/$/, "");
  } catch { throw new WorkspaceInputError("Enter an HTTP(S) base URL without credentials or a base URL variable such as {{baseUrl}}."); }
}

export function cleanPath(value: unknown) {
  if (typeof value !== "string" || !/^\/(?!\/)[\w/.:{}-]{0,500}$/.test(value) || value.split("/").includes("..")) return null;
  return value.replace(/\{\{([A-Za-z_]\w*)\}\}|\{([A-Za-z_]\w*)\}|:([A-Za-z_]\w*)/g, (_text, a, b, c) => `{{${a || b || c}}}`);
}

function authReference(auth: unknown): RequestAuth | undefined {
  const input = auth && typeof auth === "object" ? object(auth) : {};
  const ref = (value: unknown, name: string) => typeof value === "string" && safeCredentialReference.test(value) ? value : "{{" + name + "}}";
  if (input.type === "bearer") return { type: "bearer", token: ref(input.token, "apiToken") };
  if (input.type === "basic") return { type: "basic", username: ref(input.username, "apiUsername"), password: ref(input.password, "apiPassword") };
  if (input.type === "api-key" && typeof input.name === "string" && /^[\w-]{1,64}$/.test(input.name)
      && (input.location === "header" || input.location === "query")) return {
    type: "api-key", name: input.name, location: input.location, value: ref(input.value, "apiKey"),
  };
}

export function targetEvidence(raw: unknown) {
  const request = object(raw);
  const method = HTTP_METHODS.find((entry) => entry === request.method);
  const url = boundedText(request.url, 4096);
  let parsed: URL;
  try {
    parsed = new URL(url.replace(/^\{\{\w+\}\}/, "https://template.invalid").replace(/\{\{\w+\}\}/g, "parameter"));
    if (!method || !/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) throw new Error();
  } catch { throw new WorkspaceInputError("Choose a request with a valid HTTP(S) URL or base URL variable."); }
  const query = [...parsed.searchParams.keys()].filter((key) => /^[\w.-]{1,64}$/.test(key) && !sensitiveName.test(key));
  const [pathUrl] = url.split(/[?#]/, 1);
  const safeQuery = query.map((key) => `${encodeURIComponent(key)}={{${key.replace(/[^\w]/g, "_").replace(/^\d/, "_$&")}}}`).join("&");
  const auth = authReference(request.auth);
  const path = parsed.pathname.replace(/\b[\da-f]{8}-[\da-f-]{27,}\b|\d{4,}|[\w.%+-]+%40[\w.-]+/gi, "{id}");
  const body = request.body !== undefined ? shape(request.body) : request.payload && typeof request.payload === "object"
    ? { encoding: object(request.payload).kind } : undefined;
  const headers = request.headers && typeof request.headers === "object"
    ? Object.keys(object(request.headers)).filter((key) => /^[\w-]{1,64}$/.test(key) && !sensitiveName.test(key)).slice(0, 24) : [];
  // Retain the authorized request target for local review but replace obvious secret-bearing path segments.
  const safePathUrl = pathUrl.replace(markers, "{{pathValue}}").replace(emails, "{{pathValue}}");
  return { native: { url: safePathUrl + (safeQuery ? "?" + safeQuery : ""), method: method!, ...(auth && { auth }) } satisfies HttpRequest,
    evidence: { method, path: redactText(path), query, headers, body, auth: auth?.type ?? "unspecified" } };
}

export function openApiEvidence(text: string, base: string) {
  const format = /^\s*\{/.test(text) ? "json" : "yaml";
  const operations = importOperations(text, format, true).slice(0, 12);
  // Status codes and parameter constraints are retained without examples or server addresses.
  return operations.filter(({ method }) => (HTTP_METHODS as readonly string[]).includes(method)).map((operation) => {
    const mapped = importedRequestValues(operation, base);
    const path = cleanPath(operation.path);
    if (!path) throw new WorkspaceInputError("Review OpenAPI paths before generating tests.");
    const target = targetEvidence({ method: operation.method, url: base + path, body: operation.body,
      headers: Object.fromEntries(mapped.headers.map(({ key, value }) => [key, value])) });
    const responses = operation.responseStatuses.filter((key) => /^\d{3}$/.test(key)).map(Number);
    const bodySchema = schemaEvidence(operation.requestSchema);
    return { ...target, evidence: { ...target.evidence, responses, bodySchema, parameters: operation.parameters
      .filter(({ name }) => !sensitiveName.test(name)).slice(0, 24).map(({ name, location, required }) => ({ name, location, required })) } };
  });
}

export function curlEvidence(source: string) {
  const { draft, warnings } = parseCurl(source);
  let body;
  try { body = draft.config.bodyText ? JSON.parse(draft.config.bodyText) : undefined; }
  catch { throw new WorkspaceInputError("Review the cURL JSON body before generating tests."); }
  return { ...targetEvidence({ url: draft.url + (draft.config.queries.length ? "?" + new URLSearchParams(draft.config.queries.map(({ key, value }) => [key, value])) : ""),
    method: draft.method as RequestMethod, body,
    auth: draft.config.auth.type === "bearer" ? { type: "bearer", token: draft.config.auth.value } :
      draft.config.auth.type === "basic" ? { type: "basic", username: draft.config.auth.username, password: draft.config.auth.value } : undefined }), warnings };
}
