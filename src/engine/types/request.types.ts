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

export type Upload = { name: string; mediaType: string; base64: string };
export type FormField = { key: string; value: string };
export type WirePayload =
  | { kind: "text" | "xml" | "html"; text: string }
  | { kind: "form"; fields: FormField[] }
  | { kind: "multipart"; parts: (FormField | { key: string; file: Upload })[] }
  | { kind: "binary"; file: Upload };

export interface HttpRequest {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: JsonValue;
  payload?: WirePayload;
  cookies?: FormField[];
  timeoutMs?: number;
  maxRedirects?: number;
  auth?: RequestAuth;
}
