/** Purpose: Derives display-only request and response metadata without changing execution inputs. */
import type { HttpResponse } from "@/engine/types/response.types";

export function pathParameters(url: string) {
  const address = url.trim().split(/[?#]/, 1)[0];
  // Ignore scheme/authority (including ports and host templates). Keep incomplete paths inspectable.
  const path = address.replace(/^(?:[a-z][a-z\d+.-]*:\/\/[^/]*|\{\{[^{}]+\}\}(?=\/|$))/i, "");
  const names = new Set<string>();
  for (const match of path.matchAll(/\/:(\w[\w-]*)/g)) names.add(match[1]);
  for (const match of path.matchAll(/\{([^{}]+)\}/g)) {
    const index = match.index ?? 0;
    if (path[index - 1] !== "{" && path[index + match[0].length] !== "}") names.add(match[1]);
  }
  return [...names];
}

export function responsePresentation(response: HttpResponse) {
  const json = response.bodyFormat === "json" || typeof response.body !== "string";
  const rawBody = json ? JSON.stringify(response.body) : String(response.body);
  const prettyBody = json ? JSON.stringify(response.body, null, 2) : rawBody;
  const headersText = response.headers.map(([name, value]) => `${name}: ${value}`).join("\n");
  // The engine returns a parsed/redacted body, not the original wire bytes.
  // Use one compact representation so the size doesn't change with viewer tabs or formatting.
  const bytes = new TextEncoder().encode(rawBody).length;
  return { json, rawBody, prettyBody, headersText, bytes };
}
