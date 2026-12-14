/** Purpose: Maps a reviewed OpenAPI operation to the request editor and bulk import draft format. */

import type { ImportedOperation } from "./openApiMapping";

export function importedRequestValues(operation: ImportedOperation, server: string) {
  const path: { key: string; value: string }[] = [];
  const queries: { key: string; value: string }[] = [];
  const headers: { key: string; value: string }[] = [];
  const cookies: { key: string; value: string }[] = [];
  for (const parameter of operation.parameters) {
    if (parameter.value === undefined) continue;
    if (parameter.location === "path") path.push({ key: parameter.name, value: parameter.value });
    if (parameter.location === "query") queries.push({ key: parameter.name, value: parameter.value });
    if (parameter.location === "header") headers.push({ key: parameter.name, value: parameter.value });
    if (parameter.location === "cookie") cookies.push({ key: parameter.name, value: parameter.value });
  }

  let url = server.replace(/\/$/, "") + operation.path;
  try {
    const base = new URL(server);
    if ((base.protocol === "http:" || base.protocol === "https:") && !base.username && !base.password) {
      url = base.origin + base.pathname.replace(/\/$/, "") + operation.path + base.search + base.hash;
    }
  } catch {
    // Keep relative or incomplete server URLs editable instead of choosing an undocumented origin.
  }
  const bodyAllowed = operation.method !== "GET" && operation.method !== "HEAD";
  const body = bodyAllowed ? operation.body : undefined;
  const advanced = bodyAllowed ? operation.advancedBody : undefined;
  const type = operation.contentType ?? (body !== undefined ? "application/json" : undefined);
  if (bodyAllowed && type && advanced?.mode !== "multipart" && !headers.some((header) => header.key.toLowerCase() === "content-type")) {
    headers.push({ key: "Content-Type", value: type });
  }
  return { url, queries, headers, bodyText: body === undefined ? "" : JSON.stringify(body, null, 2),
    advanced: advanced || path.length || cookies.length ? { ...advanced, path, cookies } : undefined };
}
