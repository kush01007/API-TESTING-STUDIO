/**
 * Purpose: Defines engine-level TypeScript types for captured HTTP responses and metadata.
 */

import type { JsonValue } from "./request.types";

export interface HttpResponse {
  kind: "response";
  statusCode: number;
  headers: [name: string, value: string][];
  body: JsonValue;
  bodyFormat?: "json" | "text";
  durationMs: number;
}

export type RequestExecutionResult =
  | HttpResponse
  | {
      kind: "timeout" | "network-error" | "invalid-request";
      message: string;
      durationMs: number;
    };
