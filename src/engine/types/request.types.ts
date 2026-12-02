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

export interface HttpRequest {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: JsonValue;
  timeoutMs?: number;
}
