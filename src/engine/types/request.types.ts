/**
 * Purpose: Defines engine-level TypeScript types for outbound HTTP test requests.
 */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type RequestAuth =
  | { type: "bearer"; token: string }
  | { type: "basic"; username: string; password: string }
  | { type: "api-key"; location: "header" | "query"; name: string; value: string };

export interface HttpRequest {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: JsonValue;
  timeoutMs?: number;
  auth?: RequestAuth;
}
