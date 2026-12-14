/** Purpose: Formats effective HTTP configuration using the shared server-side redactor. */

import "server-only";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { RequestInspection } from "@/engine/types/response.types";
import { variableNames, type VariableBindings } from "@/engine/chaining/variableResolver";
import { playgroundRedactor } from "./playground-output-redaction";
import { cookiePairs } from "./credential-text";

export function variableStates(value: unknown, bindings?: VariableBindings): NonNullable<RequestInspection["variables"]> {
  // File bytes are opaque and can never contain a template to resolve.
  const names = [...new Set(variableNames(JSON.stringify(value, (key, item) => key === "base64" ? "" : item) ?? ""))];
  return names.map((name) => ({ name, state: bindings?.disabled?.has(name) ? "disabled" : !bindings?.values.has(name) ? "missing"
    : bindings.secrets?.has(name) ? "secret" : "resolved" }));
}

export function publicInspection(request: HttpRequest, outgoing: Request, requestBytes: number, secrets: JsonValue[],
  variables?: RequestInspection["variables"]): RequestInspection {
  const redact = playgroundRedactor([request], secrets);
  const preview = redact.preview({ ...request, url: outgoing.url, headers: Object.fromEntries(outgoing.headers) });
  return { url: preview.url, method: outgoing.method, headers: Object.entries(preview.headers ?? {}),
    cookies: cookiePairs(outgoing.headers.get("cookie") ?? "").map(({ key }) => redact.text(key)),
    authentication: request.auth?.type ?? "none", body: preview.body, requestBytes, timeoutMs: request.timeoutMs ?? 10_000, variables };
}
