/** Purpose: Derives display-only request and response metadata without changing execution inputs. */
import type { HttpResponse } from "@/engine/types/response.types";

export { pathParameters } from "@/features/workspace/path-template";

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
