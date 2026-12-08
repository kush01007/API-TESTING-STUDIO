/**
 * Purpose: Substitutes environment and workflow variables into request definitions prior to execution.
 */

import type { HttpRequest, JsonValue, RequestAuth } from "../types/request.types";
import { VARIABLE_NAME } from "./variableExtractor";

const placeholder = `\\{\\{(${VARIABLE_NAME})\\}\\}`;
const wholePlaceholder = new RegExp(`^${placeholder}$`);

export function variableNames(template: string): string[] {
  return Array.from(template.matchAll(new RegExp(placeholder, "g")), (match) => match[1]);
}

export function resolveRequest(request: HttpRequest, variables: ReadonlyMap<string, JsonValue>): HttpRequest {
  function valueFor(name: string): JsonValue {
    const value = variables.get(name);
    if (value === undefined) throw new Error(`Variable ${name} has not been extracted.`);
    return value;
  }

  function text(template: string, escape = false): string {
    const remaining = template.replace(new RegExp(placeholder, "g"), "");
    if (remaining.includes("{{") || remaining.includes("}}")) throw new Error("Use {{variableName}} for substitutions.");
    return template.replace(new RegExp(placeholder, "g"), (_match, name: string) => {
      const value = valueFor(name);
      if (value !== null && typeof value === "object") throw new Error(`Variable ${name} is not a scalar value.`);
      return escape ? encodeURIComponent(String(value)) : String(value);
    });
  }

  function body(value: JsonValue, depth = 0): JsonValue {
    if (depth > 50) throw new Error("The JSON body is too deeply nested to resolve.");
    if (typeof value === "string") {
      const match = wholePlaceholder.exec(value);
      return match ? valueFor(match[1]) : text(value);
    }
    if (Array.isArray(value)) return value.map((item) => body(item, depth + 1));
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, body(child, depth + 1)]));
    }
    return value;
  }

  function authentication(auth: RequestAuth): RequestAuth {
    switch (auth.type) {
      case "bearer": return { type: "bearer", token: text(auth.token) };
      case "basic": return { type: "basic", username: text(auth.username), password: text(auth.password) };
      case "api-key": return { ...auth, name: text(auth.name), value: text(auth.value) };
    }
  }

  // Escape substitutions in paths and queries while permitting an entire URL or origin to be a variable.
  const queryStart = request.url.indexOf("?");
  const address = queryStart < 0 ? request.url : request.url.slice(0, queryStart);
  const parts = /^((?:https?:\/\/|\{\{[^{}]+\}\})[^/]*)(\/.*)$/i.exec(address);
  const url = (parts ? text(parts[1]) + text(parts[2], true) : text(address)) +
    (queryStart < 0 ? "" : text(request.url.slice(queryStart), true));

  return {
    ...request, url,
    body: request.body === undefined ? undefined : body(request.body),
    headers: request.headers && Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, text(value)])),
    auth: request.auth && authentication(request.auth),
  };
}
