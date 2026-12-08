/**
 * Purpose: Applies the same development and sandbox request checks to all playground routes.
 */

import type { HttpRequest, JsonValue, RequestAuth } from "@/engine/types/request.types";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS, MAX_TIMEOUT_MS, SANDBOX_ORIGIN } from "./playground-config";

const restrictedHeaders = new Set([
  "connection", "content-length", "expect", "host", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade",
]);

function isRestrictedHeader(name: string) {
  return restrictedHeaders.has(name) || name.startsWith("proxy-");
}

function validCredential(value: unknown): value is string {
  return typeof value === "string" && value.length <= 2048 && value.trim().length > 0 &&
    Array.from(value).every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127);
}

export function validatePlaygroundAuth(input: unknown): Validation<RequestAuth> {
  if (!isObject(input)) return invalid("Choose a supported authentication scheme.");
  switch (input.type) {
    case "bearer":
      if (!validCredential(input.token) || !/^[!-~]+$/.test(input.token)) return invalid("Enter a Bearer token without spaces.");
      return { ok: true, value: { type: "bearer", token: input.token } };
    case "basic":
      if (!validCredential(input.username) || input.username.includes(":") || !validCredential(input.password)) {
        return invalid("Enter a Basic Auth username without a colon and a password.");
      }
      return { ok: true, value: { type: "basic", username: input.username, password: input.password } };
    case "api-key": {
      const { location, name, value } = input;
      if ((location !== "header" && location !== "query") || !validCredential(name) || name.length > 128 || !validCredential(value)) {
        return invalid("Enter an API key name, value, and a header or query location.");
      }
      if (location === "query") return { ok: true, value: { type: "api-key", location, name, value } };
      const lower = name.toLowerCase();
      if (isRestrictedHeader(lower)) return invalid("Choose an API key header that is not managed by the playground.");
      try {
        new Headers().set(name, value);
      } catch {
        return invalid("The API key header name or value is invalid.");
      }
      return { ok: true, value: { type: "api-key", location, name: lower, value } };
    }
    default:
      return invalid("Choose a supported authentication scheme.");
  }
}

export type Validation<T> = { ok: true; value: T } | { ok: false; message: string; status: number };

export function invalid(message: string, status = 400): Validation<never> {
  return { ok: false, message, status };
}

export function playgroundJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function readPlaygroundJson(request: Request, maxBytes?: number): Promise<Validation<unknown>> {
  if (process.env.NODE_ENV !== "development") return invalid("The playground is available only in development.", 404);

  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") return invalid("Send the request configuration as application/json.", 415);

  try {
    if (maxBytes === undefined) return { ok: true, value: await request.json() };
    if (!request.body) return invalid("The request configuration contains invalid JSON.");

    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        return invalid("The test configuration is too large.", 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return { ok: true, value: JSON.parse(text + decoder.decode()) as unknown };
  } catch {
    return invalid("The request configuration contains invalid JSON.");
  }
}

// JSON decoding limits the value types, but numbers can still exceed JavaScript's finite range.
function hasFiniteNumbers(value: unknown): value is JsonValue {
  const pending = [value];
  while (pending.length > 0) {
    const item = pending.pop();
    if (typeof item === "number" && !Number.isFinite(item)) return false;
    if (item !== null && typeof item === "object") {
      for (const child of Object.values(item)) pending.push(child);
    }
  }
  return true;
}

export function validatePlaygroundRequest(config: unknown): Validation<HttpRequest> {
  if (!isObject(config)) return invalid("The request configuration must be a JSON object.");

  const { method, url, headers, body, auth, timeoutMs = DEFAULT_TIMEOUT_MS } = config;
  if (typeof method !== "string" || !HTTP_METHODS.some((allowed) => method === allowed)) {
    return invalid("Choose a supported HTTP method.");
  }

  let target: URL;
  try {
    if (typeof url !== "string") return invalid("Enter an absolute API URL.");
    target = new URL(url);
  } catch {
    return invalid("Enter a valid absolute API URL.");
  }
  if (target.protocol !== "http:" || target.origin !== SANDBOX_ORIGIN || target.username || target.password) {
    return invalid(`Requests must target ${SANDBOX_ORIGIN} without credentials in the URL.`);
  }

  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    return invalid(`Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`);
  }
  if (body !== undefined && (method === "GET" || method === "HEAD")) return invalid(`${method} requests cannot have a body.`);
  if (body !== undefined && !hasFiniteNumbers(body)) return invalid("The JSON body must contain only finite numbers.");

  const outgoingHeaders = new Headers();
  if (headers !== undefined) {
    if (!isObject(headers)) return invalid("Headers must be a JSON object with string values.");
    for (const [name, value] of Object.entries(headers)) {
      const lowerName = name.toLowerCase();
      if (isRestrictedHeader(lowerName)) {
        return invalid("Connection and request framing headers are managed by the playground.");
      }
      if (typeof value !== "string") return invalid("Header values must be strings.");
      try {
        outgoingHeaders.append(name, value);
      } catch {
        return invalid("A request header has an invalid name or value.");
      }
    }
  }

  let checkedAuth: RequestAuth | undefined;
  if (auth !== undefined) {
    const checked = validatePlaygroundAuth(auth);
    if (!checked.ok) return checked;
    checkedAuth = checked.value;
    const apiKey = checkedAuth.type === "api-key" ? checkedAuth : undefined;
    if (outgoingHeaders.has("authorization") ||
        (apiKey?.location === "header" && outgoingHeaders.has(apiKey.name)) ||
        (apiKey?.location === "query" && target.searchParams.has(apiKey.name))) {
      return invalid("Set the credential in the Auth section only. Remove the duplicate header or query parameter.");
    }
  }

  return { ok: true, value: { url: target.href, method, headers: Object.fromEntries(outgoingHeaders), body, timeoutMs, auth: checkedAuth } };
}
