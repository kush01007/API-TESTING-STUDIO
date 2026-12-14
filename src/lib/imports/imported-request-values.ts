/** Purpose: Maps a reviewed OpenAPI operation to the request editor and bulk import draft format. */

import type { ImportedOperation } from "./openApiMapping";

export function importedRequestValues(operation: ImportedOperation, server: string) {
  let path = operation.path;
  const queries: { key: string; value: string }[] = [];
  const headers: { key: string; value: string }[] = [];
  for (const parameter of operation.parameters) {
    if (parameter.value === undefined) continue;
    if (parameter.location === "path") path = path.replaceAll(`{${parameter.name}}`, encodeURIComponent(parameter.value));
    if (parameter.location === "query") queries.push({ key: parameter.name, value: parameter.value });
    if (parameter.location === "header") headers.push({ key: parameter.name, value: parameter.value });
  }

  let url = server.replace(/\/$/, "") + path;
  try {
    const base = new URL(server);
    if (base.protocol === "http:" || base.protocol === "https:") {
      base.pathname = base.pathname.replace(/\/$/, "") + path;
      url = base.href;
    }
  } catch {
    // Keep relative or incomplete server URLs editable instead of choosing an undocumented origin.
  }
  const body = operation.method === "GET" || operation.method === "HEAD" ? undefined : operation.body;
  if (body !== undefined && !headers.some((header) => header.key.toLowerCase() === "content-type")) {
    headers.push({ key: "Content-Type", value: "application/json" });
  }
  return { url, queries, headers, bodyText: body === undefined ? "" : JSON.stringify(body, null, 2) };
}
