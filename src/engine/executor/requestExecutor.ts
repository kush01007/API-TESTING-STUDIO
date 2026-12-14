/**
 * Purpose: Sends HTTP requests to target APIs and captures their responses for testing.
 */

import type { HttpRequest, JsonValue } from "../types/request.types";
import type { HttpResponse, RequestExecutionResult } from "../types/response.types";
import { applyRequestAuth } from "./requestAuth";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

function parseResponseBody(text: string, contentType: string | null): Pick<HttpResponse, "body" | "bodyFormat"> {
  const mediaType = contentType?.split(";", 1)[0].trim().toLowerCase();

  if (mediaType === "application/json" || mediaType?.endsWith("+json")) {
    try {
      return { body: JSON.parse(text) as JsonValue, bodyFormat: "json" };
    } catch {
      // Keep the original body when an API labels malformed data as JSON.
    }
  }

  return { body: text, bodyFormat: "text" };
}

export async function executeRequest(request: HttpRequest, cancellation?: AbortSignal): Promise<RequestExecutionResult> {
  const startTime = performance.now();
  const cancelled = (): RequestExecutionResult => ({ kind: "cancelled", message: "Execution cancelled.", durationMs: performance.now() - startTime });
  if (cancellation?.aborted) return cancelled();
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    return {
      kind: "invalid-request",
      message: `Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`,
      durationMs: performance.now() - startTime,
    };
  }

  let outboundRequest: Request;
  try {
    const headers = new Headers(request.headers);
    let body: string | undefined;

    if (request.body !== undefined) {
      body = JSON.stringify(request.body);
      if (!headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }
    }

    const url = applyRequestAuth(request, headers);
    outboundRequest = new Request(url, { method: request.method, headers, body });
  } catch {
    return {
      kind: "invalid-request",
      message: "Could not build the HTTP request. Check the URL, method, headers, and body.",
      durationMs: performance.now() - startTime,
    };
  }

  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout;
  try {
    // Capture the target's redirect response without following it.
    const response = await fetch(outboundRequest, { signal, redirect: "manual" });
    // Reading the body here keeps the download inside the timeout.
    const text = await response.text();
    if (cancellation?.aborted) return cancelled();
    const body = parseResponseBody(text, response.headers.get("content-type"));

    return {
      kind: "response",
      statusCode: response.status,
      headers: Array.from(response.headers),
      ...body,
      durationMs: performance.now() - startTime,
    };
  } catch {
    const durationMs = performance.now() - startTime;

    if (cancellation?.aborted) return cancelled();
    if (timeout.aborted) {
      return { kind: "timeout", message: `Request timed out after ${timeoutMs} ms.`, durationMs };
    }

    return { kind: "network-error", message: "Could not complete the HTTP request.", durationMs };
  }
}
