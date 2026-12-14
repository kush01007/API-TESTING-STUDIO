/**
 * Purpose: Sends HTTP requests to target APIs and captures their responses for testing.
 */

import type { HttpRequest, JsonValue } from "../types/request.types";
import type { HttpResponse, RequestExecutionResult } from "../types/response.types";
import { buildHttpRequest, mediaType } from "./requestPayload";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
export const MAX_RESPONSE_BYTES = 256 * 1024;

async function captureBytes(response: Response) {
  const reader = response.body?.getReader();
  const bytes = new Uint8Array(MAX_RESPONSE_BYTES);
  let count = 0;
  if (!reader) return { bytes: bytes.subarray(0, 0), complete: true };
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return { bytes: bytes.subarray(0, count), complete: true };
      const remaining = MAX_RESPONSE_BYTES - count;
      bytes.set(chunk.value.subarray(0, remaining), count);
      count += Math.min(remaining, chunk.value.length);
      if (chunk.value.length > remaining) {
        void reader.cancel().catch(() => {});
        return { bytes, complete: false };
      }
    }
  } finally { reader.releaseLock(); }
}

function textual(type: string) {
  return !type || type.startsWith("text/") || type === "application/json" || type === "application/xml" ||
    type.endsWith("+json") || type.endsWith("+xml") && type !== "image/svg+xml" || type === "application/x-www-form-urlencoded";
}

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

export async function executeRequest(request: HttpRequest, cancellation?: AbortSignal, inspection?: {
  raster?: (type: string, bytes: Uint8Array) => "sandbox-pixel" | undefined;
  outgoing?: (outgoing: Request, bytes: number) => void;
}): Promise<RequestExecutionResult> {
  const startTime = performance.now();
  const cancelled = (requestBytes?: number): RequestExecutionResult => ({
    kind: "cancelled", message: "Execution cancelled.", durationMs: performance.now() - startTime,
    ...(requestBytes !== undefined && { requestBytes }),
  });
  if (cancellation?.aborted) return cancelled();
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    return {
      kind: "invalid-request",
      message: `Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`,
      durationMs: performance.now() - startTime,
    };
  }

  let outgoing: Request;
  let requestBytes: number;
  try {
    const built = buildHttpRequest(request);
    outgoing = built.outgoing;
    requestBytes = typeof built.requestBytes === "number" ? built.requestBytes : await built.requestBytes;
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
    if (cancellation?.aborted) return cancelled(requestBytes);
    inspection?.outgoing?.(outgoing, requestBytes);
    const response = await fetch(outgoing, { signal, redirect: "manual" });
    const { bytes, complete } = await captureBytes(response);
    if (cancellation?.aborted) return cancelled(requestBytes);
    const contentType = response.headers.get("content-type");
    const type = mediaType(contentType ?? "");
    const withheld = request.payload?.kind === "binary" || request.payload?.kind === "multipart" && request.payload.parts.some((part) => "file" in part);
    let binary = Boolean(bytes.length && !textual(type));
    let text = "";
    if (complete && !binary) {
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (text.includes("\0")) binary = true;
      } catch { binary = true; }
    }
    // Do not release partial documents or opaque bytes as text.
    const body = parseResponseBody(complete && !binary && !withheld ? text : "", complete && !binary && !withheld ? contentType : null);
    const raster = complete && binary ? inspection?.raster?.(type, bytes) : undefined;
    const headers = withheld ? [] : Array.from(response.headers).filter(([name]) => name !== "set-cookie");
    if (!withheld) for (const cookie of response.headers.getSetCookie()) headers.push(["set-cookie", cookie]);

    return {
      kind: "response",
      statusCode: response.status,
      headers,
      ...body,
      requestBytes,
      capture: { mediaType: withheld ? "" : type, bytes: bytes.byteLength, complete, binary: binary || withheld, ...(withheld && { withheld: true }), ...(!withheld && raster && { raster }) },
      durationMs: performance.now() - startTime,
    };
  } catch {
    const durationMs = performance.now() - startTime;

    if (cancellation?.aborted) return cancelled(requestBytes);
    if (timeout.aborted) {
      return { kind: "timeout", message: `Request timed out after ${timeoutMs} ms.`, durationMs, requestBytes };
    }

    return { kind: "network-error", message: "Could not complete the HTTP request.", durationMs, requestBytes };
  }
}
