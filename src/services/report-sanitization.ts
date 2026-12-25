/** Purpose: Redacts retained evidence again before it leaves the workspace. */

import type { JsonValue } from "@/engine/types/request.types";
import { isSensitiveName } from "@/features/playground/sensitive-fields";
import { cookiePairs, mapCredentialText } from "@/features/playground/credential-text";
import { WorkspaceInputError } from "@/features/workspace/workspace-data";

const redacted = "[redacted]";
const privateField = /^(?:auth|username|passwd|private.?key|signature|file(?:name|path|contents?|bytes)?|base64|captureReceipt|replay|actorId|variables|credentials?)$/i;
const sensitive = (key: string) => privateField.test(key) || isSensitiveName(key);
export const reportObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function reportSanitizer(sources: unknown[]) {
  const aliases = new Set<string>();
  const customKeys = new Set<string>();
  const hasSecret = (key: string) => sensitive(key) || customKeys.has(key.toLowerCase());
  let budget = 20000;
  let aliasBytes = 0;
  function remember(value: unknown, unrelated = false) {
    if (typeof value !== "string" || value.length === 0 || /^\s*$/.test(value) || value === redacted) return;
    if (value.length > 8192) throw new WorkspaceInputError("Report evidence contains a credential beyond the export limit.");
    const values = [value, encodeURIComponent(value.toWellFormed()), new URLSearchParams({ v: value }).toString().slice(2)];
    const credential = /^(?:Bearer|Basic)\s+(\S+)/i.exec(value)?.[1];
    if (credential) values.push(credential);
    if (credential && /^Basic\s/i.test(value)) {
      const decoded = Buffer.from(credential, "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      if (separator >= 0) values.push(decoded.slice(0, separator), decoded.slice(separator + 1));
    }
    if (!unrelated) for (const { value: cookie } of cookiePairs(value)) if (cookie && cookie !== redacted) values.push(cookie);
    for (const entry of values) {
      if (!entry || aliases.has(entry)) continue;
      aliasBytes += entry.length;
      if (aliasBytes > 48000) throw new WorkspaceInputError("Report evidence exceeds the credential screening limit. Export fewer executions.");
      aliases.add(entry);
    }
  }

  function scan(node: unknown, credentials = false, depth = 0) {
    if (--budget < 0 || depth > 48) throw new WorkspaceInputError("Report evidence is too complex to screen. Export fewer executions.");
    if (typeof node === "string") {
      if (credentials) remember(node);
      mapCredentialText(node, hasSecret, (value) => { remember(value); return value; });
      for (const match of node.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
        try {
          const url = new URL(match[0]);
          remember(decodeURIComponent(url.username), true); remember(decodeURIComponent(url.password), true);
          for (const [key, value] of url.searchParams) if (hasSecret(key)) remember(value, true);
        } catch (error) {
          if (!(error instanceof TypeError || error instanceof URIError)) throw error;
        }
      }
      return;
    }
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      if (node.length === 2 && typeof node[0] === "string" && hasSecret(node[0])) scan(node[1], true, depth + 1);
      else for (const item of node) scan(item, credentials, depth + 1);
      return;
    }
    const entry = reportObject(node);
    if (entry.type === "api-key" && typeof entry.name === "string") customKeys.add(entry.name.toLowerCase());
    const named = entry.name ?? entry.key;
    if (typeof named === "string" && hasSecret(named)) remember(entry.value);
    if (pathIsSensitive(entry.path)) { scan(entry.previous, true, depth + 1); scan(entry.current, true, depth + 1); }
    for (const [key, value] of Object.entries(entry)) {
      if (/^(?:file|base64|fileBytes|variables|captureReceipt|replay)$/i.test(key)) continue;
      scan(value, credentials || hasSecret(key), depth + 1);
    }
  }
  function pathIsSensitive(path: unknown) {
    const parts = typeof path === "string" ? path.split(/[./\[\]"']+/) : Array.isArray(path) ? path : [];
    return parts.some((part) => typeof part === "string" && hasSecret(part));
  }
  for (const source of sources) scan(source);
  const longAliases = [...aliases].filter((value) => value.length >= 4).sort((a, b) => b.length - a.length);
  const pattern = longAliases.length ? new RegExp(longAliases.map((value) => value.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&")).join("|"), "g") : null;
  const shortAliases = new Set([...aliases].filter((value) => value.length < 4));
  function publicUrl(value: string) {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) ? url.origin + url.pathname : null;
    } catch { return null; }
  }
  function text(value: unknown, limit = 1000): string | null {
    if (typeof value !== "string" || !value) return null;
    if (aliases.has(value)) return redacted;
    const clean = mapCredentialText(value.replace(/\u0000/g, ""), hasSecret, () => redacted)
      .replace(/https?:\/\/[^\s"'<>]+/gi, (url) => publicUrl(url) ?? "[URL omitted]")
      .replace(/([?&](?:[^=\s&]*)(?:password|secret|token|api[-_]?key|cookie|session)[^=\s&]*=)[^&\s"'<>]*/gi, "$1[redacted]")
      .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]+/gi, redacted)
      .replace(/\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|gh[pousr]_[\w]+|sk_(?:live|test)_[\w-]+)\b/g, redacted)
      .replace(/(?:file:\/\/[^\s"'<>]+|(?<![A-Za-z\d])[A-Za-z]:[\\/](?![\\/])[^\r\n"'<>]+|\\\\[^\\\s]+\\[^\r\n"'<>]+|(?<![\w./:])\/(?:Users|home|private|tmp|var\/tmp|root|mnt)\/[^\r\n"'<>]+)/gi, "[private path omitted]");
    const longMasked = pattern ? clean.replace(pattern, redacted) : clean;
    const masked = shortAliases.size ? longMasked.replace(/[\p{L}\p{N}]+/gu, (word) => shortAliases.has(word) ? redacted : word) : longMasked;
    const valid = masked.toWellFormed().replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, "");
    return valid.length <= limit ? valid : valid.slice(0, limit).toWellFormed() + " [truncated]";
  }
  function endpoint(value: unknown) {
    if (typeof value !== "string") return null;
    return text(publicUrl(value), 800);
  }
  function data(value: unknown, depth = 0): JsonValue {
    if (depth > 12) return "[nested evidence omitted]";
    if (typeof value === "string") return text(value, 1500) ?? "";
    if (typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return aliases.has(String(value)) ? redacted : value;
    if (Array.isArray(value)) {
      const safe = value.slice(0, 50).map((item) => data(item, depth + 1));
      if (value.length > 50) safe.push("[additional items omitted]");
      return safe;
    }
    if (!value || typeof value !== "object") return null;
    const entry = reportObject(value);
    if (entry.content === "File contents omitted" || typeof entry.base64 === "string") return "[uploaded file omitted]";
    if (typeof entry.name === "string" && hasSecret(entry.name) && Object.hasOwn(entry, "value")) return { name: text(entry.name), value: redacted };
    const entries = Object.entries(value);
    const safe = Object.fromEntries(entries.slice(0, 60).map(([key, item]) =>
      [text(key, 160) ?? "[field]", hasSecret(key) ? redacted : data(item, depth + 1)]));
    if (entries.length > 60) safe["[additional properties]"] = "[omitted]";
    return safe;
  }
  function headers(value: unknown) {
    const pairs = Array.isArray(value) ? value : Object.entries(reportObject(value));
    return pairs.slice(0, 40).flatMap((pair) => {
      if (!Array.isArray(pair) || typeof pair[0] !== "string" || typeof pair[1] !== "string") return [];
      const name = pair[0];
      // Allow common diagnostic headers and exclude arbitrary credential headers.
      if (!/^(?:accept|content-type|content-length|cache-control|date|allow|retry-after)$/i.test(name)) return [];
      return [[name, text(pair[1], 400)]];
    });
  }
  function capture(value: unknown, request: boolean): JsonValue {
    if (!value || typeof value !== "object") return null;
    const input = reportObject(value);
    const context = reportObject(input.capture);
    const body = !Object.hasOwn(input, "body") ? "[body unavailable]"
      : context.withheld === true || context.binary === true ? "[capture withheld]"
      : typeof input.body === "string" && !/^(?:text|xml|html|json)$/i.test(String(input.bodyFormat ?? "")) ? "[unstructured body omitted]"
      : data(input.body);
    return request ? { method: text(input.method, 16), endpoint: endpoint(input.url), timeoutMs: finite(input.timeoutMs),
      requestBytes: finite(input.requestBytes), headers: headers(input.headers), body }
      : { httpStatus: finite(input.statusCode), durationMs: finite(input.durationMs), headers: headers(input.headers),
        body, truncated: context.truncated === true || context.complete === false || input.truncated === true, withheld: context.withheld === true };
  }
  return { text, data, endpoint, capture, pathIsSensitive };
}

export function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
