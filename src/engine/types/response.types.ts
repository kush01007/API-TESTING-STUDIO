/**
 * Purpose: Defines engine-level TypeScript types for captured HTTP responses and metadata.
 */

import type { JsonValue } from "./request.types";

export type RequestInspection = {
  url: string;
  method: string;
  headers: [string, string][];
  cookies?: string[];
  authentication: string;
  requestBytes: number;
  timeoutMs: number;
  body?: JsonValue;
  variables?: { name: string; state: "resolved" | "secret" | "missing" | "disabled" }[];
};

export type ResponseCapture = {
  mediaType: string;
  bytes: number;
  complete: boolean;
  binary: boolean;
  withheld?: boolean;
  raster?: "sandbox-pixel";
};

export interface HttpResponse {
  kind: "response";
  statusCode: number;
  headers: [name: string, value: string][];
  body: JsonValue;
  bodyFormat?: "json" | "text";
  durationMs: number;
  captureReceipt?: string;
  requestBytes?: number;
  capture?: ResponseCapture;
  cookies?: { name: string; attributes: string[] }[];
  executed?: RequestInspection;
}

export type RequestExecutionResult =
  | HttpResponse
  | {
      kind: "timeout" | "network-error" | "invalid-request" | "cancelled";
      message: string;
      durationMs: number;
      requestBytes?: number;
      executed?: RequestInspection;
    };
