/**
 * Purpose: Masks credentials and sensitive chain variables in returned playground previews and results.
 */

import { basicCredentials } from "@/engine/executor/requestAuth";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { HttpResponse } from "@/engine/types/response.types";
import { secretName } from "./sensitive-fields";
export { isSensitiveName } from "./sensitive-fields";

const mask = "[redacted]";

export function playgroundRedactor(requests: readonly HttpRequest[], sensitiveValues: readonly JsonValue[] = [], capturedResponses: readonly HttpResponse[] = []) {
  const values = new Set<string>();
  const names = new Set<string>();
  const isSecretName = (name: string) => secretName.test(name) || /^(?:[a-z\d]+[-_])*(?:secret|credential|clientsecret)$/i.test(name) || names.has(name.toLowerCase());

  function add(value: string) {
    if (!value.length) return;
    values.add(value);
    values.add(new URLSearchParams({ value }).toString().slice("value=".length));
    try { values.add(encodeURIComponent(value)); } catch { /* URL search parameters handle malformed Unicode. */ }
  }

  function addValue(input: JsonValue, stringsOnly = false) {
    const pending = [input];
    while (pending.length > 0) {
      const value = pending.pop();
      if (typeof value === "string" || (!stringsOnly && (typeof value === "number" || typeof value === "boolean"))) add(String(value));
      if (value && typeof value === "object") for (const child of Object.values(value)) pending.push(child);
    }
  }
  // Redact the value of a known credential, not just the property that holds it.
  // This also protects aliases, echoed messages and assertion evidence.
  function collectBody(input: JsonValue) {
    const pending = [input];
    while (pending.length > 0) {
      const value = pending.pop();
      if (value === null || typeof value !== "object") continue;
      for (const [key, child] of Object.entries(value)) {
        // Invalid-type generated cases may contain false or 0. Mask their named
        // field, but do not treat every ordinary boolean/number as a credential alias.
        if (isSecretName(key)) addValue(child, true);
        else pending.push(child);
      }
    }
  }
  for (const value of sensitiveValues) addValue(value);
  // Collect custom API-key names before scanning any body, regardless of request order.
  for (const { auth } of requests) if (auth?.type === "api-key") names.add(auth.name.toLowerCase());

  for (const request of requests) {
    const auth = request.auth;
    if (auth?.type === "bearer") add(auth.token);
    if (auth?.type === "basic") {
      add(auth.username);
      add(auth.password);
      add(basicCredentials(auth.username, auth.password));
    }
    if (auth?.type === "api-key") { names.add(auth.name.toLowerCase()); add(auth.value); }
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      if (!isSecretName(name)) continue;
      add(value);
      const authorization = /^(Bearer|Basic)\s+(.+)$/i.exec(value);
      if (authorization) add(authorization[2]);
      if (authorization?.[1].toLowerCase() === "basic") {
        const decoded = Buffer.from(authorization[2], "base64").toString("utf8");
        const colon = decoded.indexOf(":");
        if (colon >= 0) { add(decoded.slice(0, colon)); add(decoded.slice(colon + 1)); }
      }
    }
    for (const [name, value] of new URL(request.url).searchParams) if (isSecretName(name)) add(value);
    if (request.body !== undefined) collectBody(request.body);
  }
  for (const captured of capturedResponses) {
    collectBody(captured.body);
    for (const [name, value] of captured.headers) if (isSecretName(name)) {
      add(value);
      const authorization = /^(Bearer|Basic)\s+(.+)$/i.exec(value);
      if (authorization) add(authorization[2]);
    }
  }

  const pattern = values.size > 0 ? new RegExp([...values].sort((a, b) => b.length - a.length)
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g") : null;
  const text = (value: string) => pattern ? value.replace(pattern, mask) : value;

  function body(value: JsonValue): JsonValue {
    if (typeof value === "string") return text(value);
    if (Array.isArray(value)) return value.map(body);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([name, child]) => [text(name), isSecretName(name) && child !== "" && child !== null ? mask : body(child)]));
    }
    return value !== null && values.has(String(value)) ? mask : value;
  }

  function preview(request: HttpRequest): HttpRequest {
    const url = new URL(request.url);
    for (const name of [...url.searchParams.keys()]) if (isSecretName(name)) url.searchParams.set(name, mask);
    return {
      url: text(url.href), method: request.method, timeoutMs: request.timeoutMs,
      headers: Object.fromEntries(Object.entries(request.headers ?? {}).map(([name, value]) => [text(name), isSecretName(name) ? mask : text(value)])),
      body: request.body === undefined ? undefined : body(request.body),
    };
  }

  function response(captured: HttpResponse): HttpResponse {
    return { ...captured, headers: captured.headers.map(([name, value]) => [text(name), isSecretName(name) ? mask : text(value)]), body: body(captured.body) };
  }

  return { text, body, preview, response };
}
