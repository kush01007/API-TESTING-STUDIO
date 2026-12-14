/** Purpose: Validates typed payloads and builds bounded outbound HTTP requests. */

import type { FormField, HttpRequest, Upload, WirePayload } from "../types/request.types";
import { applyRequestAuth } from "./requestAuth";
import { validateXmlDocument } from "./xmlShape";

export const MAX_UPLOAD_BYTES = 256 * 1024;
export const MAX_TEXT_BYTES = 64 * 1024;
export const MAX_EXECUTION_BYTES = 448 * 1024;
export const HTTP_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
export const mediaType = (value: string) => value.split(";", 1)[0].trim().toLowerCase();
const encoder = new TextEncoder();
const textTypes = { text: "text/plain", xml: "application/xml", html: "text/html", form: "application/x-www-form-urlencoded" };

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Provide a valid request payload.");
  return value as Record<string, unknown>;
};
const list = (value: unknown) => {
  if (!Array.isArray(value) || value.length > 100) throw new Error("Use at most 100 request fields.");
  return value as unknown[];
};
const string = (value: unknown) => {
  if (typeof value !== "string" || !value.isWellFormed() || encoder.encode(value).length > MAX_TEXT_BYTES) throw new Error("Use valid text up to 64 KiB.");
  return value;
};
const keyOf = (value: unknown) => {
  const key = string(value);
  if (!key.trim() || key.length > 256 || [...key].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
    throw new Error("Enter a valid name for each field.");
  }
  return key;
};

export function uploadSize(file: Upload) {
  return file.base64.length / 4 * 3 - (file.base64.endsWith("==") ? 2 : file.base64.endsWith("=") ? 1 : 0);
}

export function checkedPayload(input: unknown, files = true): WirePayload | undefined {
  if (input === undefined) return undefined;
  const value = record(input);
  let size = 0;
  const file = (input: unknown): Upload => {
    if (!files) throw new Error("Uploads are kept in memory. Remove file fields before saving this automation.");
    const { name, mediaType: type, base64 } = record(input);
    if (typeof base64 !== "string" || base64.length > 4 * Math.ceil(MAX_UPLOAD_BYTES / 3) || base64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error("Provide a valid file of at most 256 KiB.");
    if (typeof type !== "string" || type.length > 128 || !/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/.test(type)) throw new Error("The upload has an invalid media type.");
    const label = keyOf(name);
    if (/[\\/]/.test(label)) throw new Error("Use a file name without a path.");
    const upload = { name: label, mediaType: type.toLowerCase(), base64 };
    size += uploadSize(upload);
    if (size > MAX_UPLOAD_BYTES) throw new Error("Uploads in one request are limited to 256 KiB in total.");
    return upload;
  };
  const field = (input: unknown): FormField => {
    const { key, value } = record(input);
    if (typeof key === "string" && key.includes("{{")) throw new Error("Use variables in form values rather than field names.");
    return { key: keyOf(key), value: string(value) };
  };
  let payload: WirePayload;
  switch (value.kind) {
    case "text":
    case "xml":
    case "html": payload = { kind: value.kind, text: string(value.text) }; break;
    case "form": payload = { kind: "form", fields: list(value.fields).map(field) }; break;
    case "multipart": payload = { kind: "multipart", parts: list(value.parts).map((entry) => {
      const part = record(entry);
      return part.file === undefined ? field(entry) : { key: keyOf(part.key), file: file(part.file) };
    }) }; break;
    case "binary": payload = { kind: "binary", file: file(value.file) }; break;
    default: throw new Error("Choose a supported request body format.");
  }
  const textBytes = encoder.encode(JSON.stringify(payload, (name, item) => name === "base64" ? "" : item)).length;
  if (textBytes > MAX_TEXT_BYTES || (payload.kind === "form" && encoder.encode(new URLSearchParams(payload.fields.map(({ key, value }) => [key, value])).toString()).length > MAX_TEXT_BYTES)) {
    throw new Error("The request text exceeds 64 KiB.");
  }
  return payload;
}

export function checkedCookies(input: unknown, resolved = true): FormField[] | undefined {
  if (input === undefined) return undefined;
  const names = new Set<string>();
  return list(input).map((entry) => {
    const { key, value } = record(entry);
    if (typeof key !== "string" || key.length > 256 || !HTTP_TOKEN.test(key) || names.has(key)) throw new Error("Use unique, valid cookie names.");
    names.add(key);
    if (typeof value !== "string" || value.length > 8192 || !value.isWellFormed() ||
      (resolved && !/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/.test(value))) {
      throw new Error("Cookie values cannot contain spaces, separators or control characters. Percent-encode them first.");
    }
    return { key, value };
  });
}

export function bodyContentType(request: HttpRequest, headers: Headers) {
  const payload = request.payload;
  if (payload && request.body !== undefined) throw new Error("Choose one request body format.");
  if ((payload || request.body !== undefined) && /^(GET|HEAD)$/i.test(request.method)) throw new Error("GET and HEAD requests cannot have a body.");
  const current = headers.get("Content-Type");
  if ((payload || request.body !== undefined) && request.auth?.type === "api-key" &&
      request.auth.location === "header" && request.auth.name.toLowerCase() === "content-type") {
    throw new Error("Use a separate API-key header. Content-Type describes the request body.");
  }
  if (payload?.kind === "multipart") {
    if (current && mediaType(current) !== "multipart/form-data") throw new Error("Remove the conflicting Content-Type header for multipart form-data.");
    // Fetch sets the boundary for the actual FormData object.
    headers.delete("Content-Type");
    return;
  }
  const expected = payload ? payload.kind === "binary" ? payload.file.mediaType : textTypes[payload.kind] : request.body !== undefined ? "application/json" : undefined;
  if (!expected) return;
  const media = current && mediaType(current);
  const compatible = media === expected || (expected === "application/json" && media?.endsWith("+json")) ||
    (expected === "application/xml" && (media === "text/xml" || media?.endsWith("+xml"))) ||
    (payload?.kind === "binary" && media === "application/octet-stream");
  if (current && !compatible) throw new Error("The Content-Type header conflicts with the selected body format.");
  const charset = current?.match(/;\s*charset\s*=\s*(?:"([^"]+)"|([^;]+))/i);
  if (charset && payload?.kind !== "binary" && !/^utf-?8$/i.test((charset[1] ?? charset[2]).trim())) {
    throw new Error("Select UTF-8 encoding for the request body.");
  }
  if (!current) headers.set("Content-Type", expected);
}

function bytes(file: Upload) {
  return Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0));
}

export function buildHttpRequest(request: HttpRequest) {
  const headers = new Headers(request.headers);
  const payload = checkedPayload(request.payload);
  const cookies = checkedCookies(request.cookies);
  if (payload?.kind === "xml") validateXmlDocument(payload.text);
  if (cookies?.length) {
    if (headers.has("Cookie") || request.auth?.type === "api-key" && request.auth.location === "header" && request.auth.name.toLowerCase() === "cookie") {
      throw new Error("Configure cookies in either the Cookies editor or the Cookie header.");
    }
    headers.set("Cookie", cookies.map(({ key, value }) => `${key}=${value}`).join("; "));
  }
  bodyContentType({ ...request, payload }, headers);
  let body: BodyInit | undefined;
  if (payload?.kind === "multipart") {
    const form = new FormData();
    for (const part of payload.parts) {
      if ("file" in part) form.append(part.key, new Blob([bytes(part.file)], { type: part.file.mediaType }), part.file.name);
      else form.append(part.key, part.value);
    }
    body = form;
  } else if (payload?.kind === "binary") body = bytes(payload.file);
  else if (payload?.kind === "form") body = new URLSearchParams(payload.fields.map(({ key, value }) => [key, value]));
  else if (payload) body = payload.text;
  else if (request.body !== undefined) body = JSON.stringify(request.body);

  const url = applyRequestAuth(request, headers);
  const outgoing = new Request(url, { method: request.method, headers, body });
  // The other encodings have fixed bytes. Read Fetch's serialization only for multipart framing.
  const requestBytes = body === undefined ? 0 : body instanceof FormData ? outgoing.clone().arrayBuffer().then((data) => data.byteLength)
    : body instanceof Uint8Array ? body.byteLength : encoder.encode(body.toString()).byteLength;
  return { outgoing, requestBytes };
}

export async function prepareHttpRequest(request: HttpRequest) {
  const { outgoing, requestBytes } = buildHttpRequest(request);
  return { outgoing, requestBytes: await requestBytes };
}
