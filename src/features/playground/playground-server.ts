/**
 * Purpose: Authenticates playground operations and validates resolved HTTP request input.
 */

import { currentUser } from "@/lib/auth";
import { invalid, jsonResponse, readJson, type Validation } from "@/lib/http";
import { isStudioRequest, matchesAccount } from "@/lib/security/studioRequest";
import { workspaceDb } from "@/lib/db";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceAccess } from "@/services/workspace-access";
import { environmentBindings } from "@/services/environment.service";
import { environmentHeader, environmentRevisionHeader, projectHeader } from "@/features/workspace/environment-data";
import { EnvironmentSecretError } from "@/lib/security/environment-secrets";
import { resolveRequest, type VariableBindings } from "@/engine/chaining/variableResolver";
import { randomUUID } from "node:crypto";
import type { LocalScope } from "@/engine/local/protocol";
import { authorizedDevice } from "@/services/local-agents";
import { historyProjectHeader, executionHeader } from "@/features/workspace/history-data";
import type { HttpRequest, JsonValue, RequestAuth } from "@/engine/types/request.types";
import { bodyContentType, checkedCookies, checkedPayload, MAX_TEXT_BYTES } from "@/engine/executor/requestPayload";
import { validateXmlDocument } from "@/engine/executor/xmlShape";
import { externalConfiguration, developmentSandbox, destinationPermitted } from "@/lib/security/outbound-config";
import { canonicalTarget, assertPublicHost, targetHostname } from "@/lib/security/outbound-destination";
import { managedOutboundHeader } from "@/lib/security/outbound-transport";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS, MAX_REQUEST_REDIRECTS, MAX_TIMEOUT_MS, SANDBOX_ORIGIN } from "./playground-config";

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
      if (managedOutboundHeader(lower)) return invalid("Choose an API key header that is not managed by Studio.");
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

export { invalid, jsonResponse as playgroundJson };
export type { Validation };

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readPlaygroundInput(request: Request, maxBytes: number | undefined, executes: boolean, useEnvironment: boolean): Promise<Validation<{
  data: unknown; bindings?: VariableBindings; secretValues: JsonValue[]; workspaceId?: string; userId: string;
  executionSessionId?: string; resolvedEnvironmentRevision?: string; local?: LocalScope;
}>> {
  const device = request.headers.get("x-studio-device");
  const config = useEnvironment ? externalConfiguration() : undefined;
  if (process.env.NODE_ENV !== "development" && !config && device === null) return invalid("API execution is unavailable on this server.", 404);
  if (!isStudioRequest(request)) return invalid("A same-origin request is required.", 403);
  try {
    const user = await currentUser(device !== null || config?.control === "postgres");
    if (!user || !matchesAccount(request, user.id)) return invalid("Sign in again to continue.", 401);
    if (!user.emailVerified) return invalid("Verify your email before using the playground.", 403);
    const selectedWorkspace = request.headers.get(workspaceHeader);
    const workspaceId = selectedWorkspace === null ? undefined : idOf(selectedWorkspace);
    let local: LocalScope | undefined;
    if (device !== null) {
      if (!workspaceId || !user.executionSessionId) return invalid("Select a workspace and project for Local Agent execution.");
      const projectId = idOf(request.headers.get(historyProjectHeader));
      const path = new URL(request.url).pathname;
      const kind = path.endsWith("/assert") ? "assert" : path.endsWith("/regression") ? "baselines" :
        path.endsWith("/workflows/run") ? "workflows" : path.includes("/tests/") ? "suites" : "request";
      local = { userId: user.id, workspaceId, projectId, deviceId: idOf(device), kind, source: "LOCAL",
        sessionId: user.executionSessionId, executionId: idOf(request.headers.get(executionHeader) ?? randomUUID()),
        retain: request.headers.get("x-studio-retain") === "1" };
      if (!path.endsWith("/cancel")) {
        const agent = await authorizedDevice(workspaceDb(), local, executes);
        local.deviceName = agent.name;
      }
      if (request.headers.has(environmentHeader) && request.headers.get(projectHeader) !== projectId) return invalid("Choose an environment in this project.");
    }
    const actor = { local, workspaceId, userId: user.id, executionSessionId: user.executionSessionId };
    // The unscoped sandbox accepts independent drafts. A selected workspace must authorize each run anew.
    if (workspaceId !== undefined) await workspaceAccess(workspaceDb(), workspaceId, user.id, executes ? "edit" : "view");
    const input = await readJson(request, maxBytes);
    if (!input.ok) return input;
    const environmentId = useEnvironment ? request.headers.get(environmentHeader) : null;
    if (environmentId === null) return { ok: true, value: { ...actor, data: input.value, secretValues: [], ...(local && { bindings: { values: new Map(), local: true } }) } };
    if (!workspaceId) return invalid("Choose a workspace and project before using an environment.");
    // Recheck membership after reading the body and before loading any stored variables.
    const environment = await environmentBindings(workspaceDb(), workspaceId, {
      environmentId: idOf(environmentId), projectId: idOf(request.headers.get(projectHeader)),
      revision: request.headers.get(environmentRevisionHeader) ?? undefined,
    }, executes ? "execute" : "preview", user.id);
    return { ok: true, value: { ...actor, data: input.value, ...environment, ...(local && { bindings: { ...environment.bindings, local: true } }) } };
  } catch (error) {
    if (error instanceof WorkspaceInputError) return invalid(error.message);
    if (error instanceof EnvironmentSecretError) return invalid(error.message, 503);
    if (error instanceof Response) {
      const { message } = await error.json() as { message: string };
      return invalid(message, error.status);
    }
    return invalid("Accounts are unavailable.", 503);
  }
}

export async function readPlaygroundJson(request: Request, maxBytes?: number, executes = true): Promise<Validation<unknown>> {
  const input = await readPlaygroundInput(request, maxBytes, executes, false);
  return input.ok ? { ok: true, value: input.value.data } : input;
}

export function readPlaygroundExecution(request: Request, maxBytes = 64 * 1024, executes = true) {
  return readPlaygroundInput(request, maxBytes, executes, true);
}

export function requestAuthTemplate(value: unknown): RequestAuth | undefined | false {
  if (value === undefined) return undefined;
  if (!isObject(value)) return false;
  if (value.type === "bearer" && typeof value.token === "string") return { type: "bearer", token: value.token };
  if (value.type === "basic" && typeof value.username === "string" && typeof value.password === "string") {
    return { type: "basic", username: value.username, password: value.password };
  }
  if (value.type === "api-key" && (value.location === "header" || value.location === "query") &&
    typeof value.name === "string" && typeof value.value === "string") {
    return { type: "api-key", location: value.location, name: value.name, value: value.value };
  }
  return false;
}

export function resolvePlaygroundRequest(config: unknown, bindings?: VariableBindings, local = false): Validation<HttpRequest> {
  if (!isObject(config) || typeof config.url !== "string" || typeof config.method !== "string") return validatePlaygroundRequest(config, local);
  try {
    if (!JSON.stringify(config).includes("{{")) return validatePlaygroundRequest(config, local);
    const { url, method, auth, body, headers, timeoutMs, maxRedirects } = config;
    const credentials = requestAuthTemplate(auth);
    if (credentials === false) return invalid("Choose a supported authentication scheme.");
    if (headers !== undefined && (!isObject(headers) || Object.values(headers).some((value) => typeof value !== "string"))) {
      return invalid("Headers must be a JSON object with string values.");
    }
    if (body !== undefined && !hasFiniteNumbers(body)) return invalid("The JSON body must contain only finite numbers.");
    const template = { url: url as string, method: method as string, body, timeoutMs: timeoutMs as number | undefined,
      maxRedirects: maxRedirects as number | undefined,
      auth: credentials, headers: headers as HttpRequest["headers"],
      payload: checkedPayload(config.payload), cookies: checkedCookies(config.cookies, false) };
    return validatePlaygroundRequest(resolveRequest(template, bindings?.values ?? new Map(), bindings), local);
  } catch (error) {
    return invalid(error instanceof RangeError ? "The request is too deeply nested or too large." :
      error instanceof Error ? error.message : "Could not resolve request variables.");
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

export function validatePlaygroundRequest(config: unknown, local = false): Validation<HttpRequest> {
  if (!isObject(config)) return invalid("The request configuration must be a JSON object.");

  const { method, url, headers, body, auth, timeoutMs = DEFAULT_TIMEOUT_MS, maxRedirects } = config;
  if (typeof method !== "string" || !HTTP_METHODS.some((allowed) => method === allowed)) {
    return invalid("Choose a supported HTTP method.");
  }

  let target: URL;
  try {
    if (typeof url !== "string") return invalid("Enter an absolute API URL.");
    target = canonicalTarget(url);
  } catch {
    return invalid("Enter a valid absolute API URL using HTTP or HTTPS without embedded credentials.");
  }
  if (!local && !developmentSandbox(target)) {
    const external = externalConfiguration();
    if (!external) return invalid(process.env.NODE_ENV === "development" ?
      `External API execution is unavailable. Requests must target the local sandbox at ${SANDBOX_ORIGIN}.` : "External API execution is unavailable on this server.");
    try { assertPublicHost(targetHostname(target)); }
    catch { return invalid("This destination is blocked. Use an approved public API origin."); }
    if (!destinationPermitted(external, target)) return invalid("This API origin or port is outside the server's external execution policy.");
  }

  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    return invalid(`Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`);
  }
  if (maxRedirects !== undefined && (typeof maxRedirects !== "number" || !Number.isInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > MAX_REQUEST_REDIRECTS)) {
    return invalid(`Use between 0 and ${MAX_REQUEST_REDIRECTS} redirects.`);
  }
  if (body !== undefined && (method === "GET" || method === "HEAD")) return invalid(`${method} requests cannot have a body.`);
  if (body !== undefined && !hasFiniteNumbers(body)) return invalid("The JSON body must contain only finite numbers.");

  const outgoingHeaders = new Headers();
  if (headers !== undefined) {
    if (!isObject(headers)) return invalid("Headers must be a JSON object with string values.");
    for (const [name, value] of Object.entries(headers)) {
      const lowerName = name.toLowerCase();
      if (managedOutboundHeader(lowerName)) {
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

  try {
    if (body !== undefined && new TextEncoder().encode(JSON.stringify(body)).length > MAX_TEXT_BYTES) return invalid("The JSON body exceeds 64 KiB.", 413);
    const payload = checkedPayload(config.payload);
    if (payload?.kind === "xml") validateXmlDocument(payload.text);
    const cookies = checkedCookies(config.cookies);
    if (cookies?.length && (outgoingHeaders.has("cookie") ||
      checkedAuth?.type === "api-key" && checkedAuth.location === "header" && checkedAuth.name.toLowerCase() === "cookie")) {
      return invalid("Configure cookies in either the Cookies editor or the Cookie header.");
    }
    const result = { url: target.href, method, headers: Object.fromEntries(outgoingHeaders), body, timeoutMs, auth: checkedAuth,
      ...(maxRedirects !== undefined && { maxRedirects }),
      ...(payload && { payload }), ...(cookies && { cookies }) };
    bodyContentType(result, new Headers(outgoingHeaders));
    return { ok: true, value: result };
  } catch (error) { return invalid(error instanceof RangeError ? "The request body is too deeply nested." : error instanceof Error ? error.message : "Invalid request body."); }
}
