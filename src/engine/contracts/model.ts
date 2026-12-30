/** Purpose: Defines the bounded, provider-independent contract snapshot and result model. */

import type { JsonValue } from "../types/request.types";

export type ObjectValue = Record<string, JsonValue>;
export type Schema = ObjectValue | boolean;
export type Media = Record<string, Schema>;
export type Parameter = { name: string; location: string; required: boolean; schema: Schema; style?: string; explode?: boolean };
export type ResponseRule = { headers: Parameter[]; content: Media; description: string };
export type AuthRule = { type: string; name: string; location: string };
export type Operation = {
  key: string; method: string; path: string; description: string; deprecated: boolean;
  parameters: Parameter[]; required: boolean; content: Media; responses: Record<string, ResponseRule>;
  security: AuthRule[][]; unsupported: string[];
};
export type Snapshot = { dialect: "3.0" | "3.1"; description: string; operations: Operation[]; warnings: string[] };
export type Outcome = "Passed" | "Violation" | "Unsupported" | "Insufficient evidence" | "Execution error";
export type Issue = { status: Exclude<Outcome, "Passed">; path: string; rule: string; message: string };
export type Validation = { operation: string; status: Outcome; issues: Issue[] };
export type Severity = "Breaking" | "Review" | "Compatible" | "Informational";
export type Change = { operation: string; path: string; severity: Severity; rule: string; reason: string; before?: JsonValue; after?: JsonValue };

export const objectOf = (value: unknown): ObjectValue =>
  value && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : {};
export const listOf = (value: unknown): JsonValue[] => Array.isArray(value) ? value : [];
export const stable = (value: unknown): string => JSON.stringify(value, (_, item) =>
  item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
export const mediaType = (value: string) => value.split(";")[0].trim().toLowerCase();

export function templateMatch(operation: Operation, method: string, url: string) {
  if (method.toUpperCase() !== operation.method) return;
  const path = url.trim().split(/[?#]/, 1)[0].replace(/^https?:\/\/[^/]+/i, "").replace(/^\{\{[^{}]+\}\}(?=\/|$)/, "");
  const segments = path.replace(/\/$/, "").split("/");
  const expected = operation.path.replace(/\/$/, "").split("/");
  if (segments.length !== expected.length) return;
  const values: Record<string, string> = Object.create(null);
  for (let i = 0; i < expected.length; i++) {
    const current = segments[i];
    const template = expected[i];
    if (template === current) continue;
    const key = /^\{([\w.-]+)\}$/.exec(template)?.[1];
    if (!key || !current) return;
    try { values[key] = decodeURIComponent(current); } catch { return; }
  }
  return values;
}

export function matchOperations(snapshot: Snapshot, method: string, url: string) {
  const matches = snapshot.operations.filter((operation) => templateMatch(operation, method, url));
  const exact = matches.filter((operation) => !operation.path.includes("{"));
  return exact.length ? exact : matches;
}
