/**
 * Purpose: Masks credentials and sensitive chain variables in returned playground previews and results.
 */

import { basicCredentials } from "@/engine/executor/requestAuth";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { HttpResponse } from "@/engine/types/response.types";
import { secretName } from "./sensitive-fields";
import { cookiePairs, mapCredentialText } from "./credential-text";
import { uploadSize } from "@/engine/executor/requestPayload";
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
  function collectCookie(value: string, response = false) {
    const pairs = cookiePairs(value);
    for (const { value: cookie } of response ? pairs.slice(0, 1) : pairs) {
      add(cookie);
      try { add(decodeURIComponent(cookie)); } catch { /* A literal cookie need not be percent encoded. */ }
    }
  }
  function collectText(value: string) {
    mapCredentialText(value, isSecretName, (secret) => { add(secret); return secret; });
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
      if (typeof value === "string") collectText(value);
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
      collectText(value);
      if (!isSecretName(name)) continue;
      add(value);
      if (name.toLowerCase() === "cookie") collectCookie(value);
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
    for (const cookie of request.cookies ?? []) collectCookie(`${cookie.key}=${cookie.value}`);
    const payload = request.payload;
    if (payload && "text" in payload) collectText(payload.text);
    if (payload?.kind === "form" || payload?.kind === "multipart") {
      for (const row of payload.kind === "form" ? payload.fields : payload.parts) {
        if ("value" in row) {
          if (isSecretName(row.key)) add(row.value);
          collectText(row.value);
        }
      }
    }
  }
  for (const captured of capturedResponses) {
    collectBody(captured.body);
    for (const [name, value] of captured.headers) {
      collectText(value);
      if (isSecretName(name)) {
        add(value);
        if (name.toLowerCase() === "set-cookie") collectCookie(value, true);
        const authorization = /^(Bearer|Basic)\s+(.+)$/i.exec(value);
        if (authorization) add(authorization[2]);
      }
    }
  }

  const pattern = values.size > 0 ? new RegExp([...values].sort((a, b) => b.length - a.length)
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g") : null;
  const text = (value: string) => pattern ? value.replace(pattern, mask) : value;

  function body(value: JsonValue): JsonValue {
    if (typeof value === "string") return mapCredentialText(text(value), isSecretName, () => mask);
    if (Array.isArray(value)) return value.map(body);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([name, child]) => [text(name), isSecretName(name) && child !== "" && child !== null ? mask : body(child)]));
    }
    return value !== null && values.has(String(value)) ? mask : value;
  }

  function preview(request: HttpRequest): HttpRequest {
    const url = new URL(request.url);
    for (const name of [...url.searchParams.keys()]) if (isSecretName(name)) url.searchParams.set(name, mask);
    const payload = request.payload;
    const file = (upload: { base64: string; mediaType: string; name: string }) =>
      ({ bytes: uploadSize(upload), mediaType: text(upload.mediaType), name: text(upload.name), content: "File contents omitted" });
    const publicPayload: JsonValue | undefined = !payload ? undefined : "text" in payload ? body(payload.text)
      : payload.kind === "binary" ? file(payload.file)
      : (payload.kind === "form" ? payload.fields : payload.parts).map((row): JsonValue => {
        if ("file" in row) return { name: text(row.key), file: file(row.file) };
        return { name: text(row.key), value: isSecretName(row.key) ? mask : body(row.value) };
      });
    return {
      url: text(url.href), method: request.method, timeoutMs: request.timeoutMs,
      headers: Object.fromEntries(Object.entries(request.headers ?? {}).map(([name, value]) => [text(name), isSecretName(name) ? mask : text(mapCredentialText(value, isSecretName, () => mask))])),
      body: request.body === undefined ? publicPayload : body(request.body),
      ...(request.cookies?.length && { cookies: request.cookies.map(({ key }) => ({ key: text(key), value: mask })) }),
    };
  }

  function response(captured: HttpResponse): HttpResponse {
    const cookies = captured.headers.flatMap(([name, value]) => {
      if (name.toLowerCase() !== "set-cookie") return [];
      const start = cookiePairs(value)[0];
      if (!start) return [];
      const attributes = value.split(";").slice(1).flatMap((entry) => {
        const attribute = entry.trim();
        return /^(?:httponly|secure|partitioned|samesite=(?:lax|strict|none)|max-age=-?\d{1,12})$/i.test(attribute) ? [attribute] : [];
      });
      return [{ name: text(start.key), attributes: attributes.map(text) }];
    });
    return { ...captured, headers: captured.headers.map(([name, value]) => [text(name), isSecretName(name) ? mask : text(mapCredentialText(value, isSecretName, () => mask))]),
      body: body(captured.body), ...(captured.capture && { capture: { ...captured.capture, mediaType: text(captured.capture.mediaType) } }),
      ...(cookies.length && { cookies }) };
  }

  return { text, body, preview, response };
}
