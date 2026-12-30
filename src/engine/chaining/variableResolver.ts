/**
 * Purpose: Substitutes environment and workflow variables into request definitions prior to execution.
 */

import type { HttpRequest, JsonValue, RequestAuth } from "../types/request.types";
import { isVariableName, VARIABLE_NAME } from "./variableExtractor";

const placeholder = `\\{\\{(${VARIABLE_NAME})\\}\\}`;
const wholePlaceholder = new RegExp(`^${placeholder}$`);
const maxResolvedSize = 64 * 1024;

export type VariableBindings = {
  local?: boolean;
  values: ReadonlyMap<string, JsonValue>;
  disabled?: ReadonlySet<string>;
  secrets?: ReadonlySet<string>;
  unconfigured?: ReadonlySet<string>;
  privateValues?: ReadonlySet<string>;
};

export function variableNames(template: string): string[] {
  return Array.from(template.matchAll(new RegExp(placeholder, "g")), (match) => match[1]);
}

export function validVariableTemplate(template: string): boolean {
  return !template.replace(new RegExp(placeholder, "g"), "").includes("{{") && variableNames(template).every(isVariableName);
}

export function encodeQueryValue(template: string): string {
  if (!validVariableTemplate(template)) throw new Error("Use {{variableName}} for query parameter substitutions.");
  return encodeURIComponent(template).replace(/%7B%7B([A-Za-z_][A-Za-z0-9_]{0,63})%7D%7D/g, "{{$1}}");
}

function createResolver(variables: ReadonlyMap<string, JsonValue>, options: Omit<VariableBindings, "values">) {
  let size = 0;
  function charge(length: number) {
    size += length;
    if (size > maxResolvedSize) throw new Error("The resolved request is too large.");
  }

  function valueFor(name: string): JsonValue {
    if (!isVariableName(name)) throw new Error("Use a simple, safe variable name.");
    if (options.disabled?.has(name)) throw new Error(`Variable ${name} is disabled.`);
    if (options.unconfigured?.has(name)) throw new Error(`Set a value for secret variable ${name}.`);
    const value = variables.get(name);
    if (options.local && /^LOCAL_[A-Z][A-Z0-9_]{0,50}$/.test(name)) return "__STUDIO_" + name + "__";
    if (value === undefined) throw new Error(`Variable ${name} is missing or has not been extracted.`);
    return value;
  }

  function text(template: string, escape = false, publicField = false): string {
    const remaining = template.replace(new RegExp(placeholder, "g"), "");
    if (remaining.includes("{{")) throw new Error("Use {{variableName}} for substitutions.");
    charge(remaining.length);
    return template.replace(new RegExp(placeholder, "g"), (_match, name: string) => {
      if (publicField && (options.secrets?.has(name) || options.local && name.startsWith('LOCAL_'))) throw new Error(`Secret variable ${name} cannot be used in a URL or parameter name.`);
      const value = valueFor(name);
      if (value !== null && typeof value === "object") throw new Error(`Variable ${name} is not a scalar value.`);
      const scalar = String(value);
      if (publicField && options.privateValues && [...options.privateValues].some((secret) => scalar === secret || (secret.length >= 8 && scalar.includes(secret)))) {
        throw new Error(`Variable ${name} contains a secret and cannot be used in a URL or parameter name.`);
      }
      const replacement = escape ? encodeURIComponent(scalar) : scalar;
      charge(replacement.length);
      return replacement;
    });
  }

  function url(template: string): string {
    // Escape path and query substitutions while allowing an entire URL or origin to be supplied.
    const queryStart = template.indexOf("?");
    const address = queryStart < 0 ? template : template.slice(0, queryStart);
    const parts = /^((?:https?:\/\/|\{\{[^{}]+\}\})[^/]*)(\/.*)$/i.exec(address);
    const path = parts?.[2].split("/").map((segment) => {
      const resolved = text(segment, true, true);
      if (resolved !== segment && /^(?:\.|%2e){1,2}$/i.test(resolved)) throw new Error("A path variable cannot resolve to a dot segment.");
      return resolved;
    }).join("/");
    return (parts ? text(parts[1], false, true) + (path ?? "") : text(address, false, true)) +
      (queryStart < 0 ? "" : text(template.slice(queryStart), true, true));
  }

  function body(value: JsonValue, depth = 0): JsonValue {
    if (depth > 50) throw new Error("The JSON body is too deeply nested to resolve.");
    if (typeof value === "string") {
      const match = wholePlaceholder.exec(value);
      if (!match) return text(value);
      const resolved = valueFor(match[1]);
      charge(JSON.stringify(resolved).length);
      return structuredClone(resolved);
    }
    if (Array.isArray(value)) return value.map((item) => body(item, depth + 1));
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, child]) => {
        if (key.includes("{{")) throw new Error("Use variables in JSON values rather than property names.");
        charge(key.length);
        return [key, body(child, depth + 1)];
      }));
    }
    return value;
  }

  function authentication(auth: RequestAuth): RequestAuth {
    switch (auth.type) {
      case "bearer": return { type: "bearer", token: text(auth.token) };
      case "basic": return { type: "basic", username: text(auth.username), password: text(auth.password) };
      case "api-key": return { ...auth, name: text(auth.name, false, true), value: text(auth.value, false, auth.location === "query") };
    }
  }

  return { text, url, body, authentication };
}

export function resolveUrl(template: string, bindings: VariableBindings): string {
  return createResolver(bindings.values, bindings).url(template);
}

export function resolveRequest(request: HttpRequest, variables: ReadonlyMap<string, JsonValue>, options: Omit<VariableBindings, "values"> = {}): HttpRequest {
  const { text, url, body, authentication } = createResolver(variables, options);
  return {
    ...request, url: url(request.url),
    body: request.body === undefined ? undefined : body(request.body),
    cookies: request.cookies?.map(({ key, value }) => ({ key, value: text(value) })),
    payload: request.payload && (() => {
      const payload = request.payload;
      if (payload.kind === "binary") return payload;
      if (payload.kind === "multipart") return { ...payload, parts: payload.parts.map((part) => "file" in part ? part : { ...part, value: text(part.value) }) };
      if (payload.kind === "form") return { ...payload, fields: payload.fields.map((field) => ({ ...field, value: text(field.value) })) };
      return { ...payload, text: text(payload.text) };
    })(),
    headers: request.headers && Object.fromEntries(Object.entries(request.headers).map(([name, value]) => {
      if (name.includes("{{")) throw new Error("Use variables in header values rather than names.");
      return [name, text(value)];
    })),
    auth: request.auth && authentication(request.auth),
  };
}
