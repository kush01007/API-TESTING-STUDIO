/**
 * Purpose: Compares bounded HTTP response snapshots and classifies deterministic differences.
 */

import type { JsonValue } from "../types/request.types";
import type { HttpResponse } from "../types/response.types";

export type RegressionSeverity = "breaking" | "nonBreaking" | "informational";
export type RegressionCategory = "status-changed" | "format-changed" | "field-added" | "field-removed" |
  "type-changed" | "array-length-changed" | "value-changed" | "response-time-degraded";

export interface RegressionDifference {
  path: string;
  category: RegressionCategory;
  severity: RegressionSeverity;
  previous?: JsonValue;
  current?: JsonValue;
  previousType?: string;
  currentType?: string;
}

export interface RegressionOptions {
  ignoredPaths?: readonly string[];
  compareValues?: boolean;
  toleranceMs?: number;
  tolerancePercent?: number;
}

export const MAX_SNAPSHOT_BYTES = 64 * 1024;
const MAX_DEPTH = 32;
const MAX_NODES = 5000;

export function validateRegressionSnapshot(response: HttpResponse): void {
  if (response.capture?.binary || response.capture?.complete === false) throw new Error("Regression snapshots need a complete text or JSON response.");
  let nodes = 0;
  let characters = 0;
  const encoder = new TextEncoder();
  for (const [name, value] of response.headers) {
    characters += name.length + value.length;
    if (++nodes > MAX_NODES || characters > MAX_SNAPSHOT_BYTES) {
      throw new Error("The response headers exceed the snapshot limit.");
    }
  }
  function check(value: JsonValue, depth: number) {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) throw new Error("The response is too deeply nested or contains too many values to compare.");
    if (typeof value === "string") characters += value.length;
    if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        characters += key.length;
        check(child, depth + 1);
      }
    }
    if (characters > MAX_SNAPSHOT_BYTES) throw new Error("The response snapshot exceeds the 64 KiB comparison limit.");
  }
  check(response.body, 0);
  if (encoder.encode(JSON.stringify(response)).byteLength > MAX_SNAPSHOT_BYTES) {
    throw new Error("The response snapshot exceeds the 64 KiB comparison limit.");
  }
}

function dataType(value: JsonValue): string {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

function pointer(path: string[]) {
  return path.length ? "/" + path.map((part) => part.replaceAll("~", "~0").replaceAll("/", "~1")).join("/") : "(body)";
}

function ignoredPatterns(paths: readonly string[]): string[][] {
  if (paths.length > 50) throw new Error("Use at most 50 ignored paths.");
  return paths.map((path) => {
    const value = path.trim();
    if (!value || value.length > 256) throw new Error("Use non-empty ignored paths of at most 256 characters.");
    const parts = value.startsWith("/") ? value.slice(1).split("/").map((key) => {
      if (/~(?![01])/.test(key)) throw new Error("Use ~0 for a tilde or ~1 for a slash in JSON Pointer paths.");
      return key.replaceAll("~1", "/").replaceAll("~0", "~");
    }) : value.split(".");
    if (!value.startsWith("/") && parts.some((part) => !part)) throw new Error("Use complete ignored paths such as items.*.id.");
    return parts;
  });
}

function encoding(response: HttpResponse): string {
  if (response.bodyFormat === "json") return "json";
  if (response.body === "") return "empty";
  return response.bodyFormat ?? (typeof response.body === "string" ? "text" : "json");
}

export function compareResponses(baseline: HttpResponse, current: HttpResponse, options: RegressionOptions = {}): RegressionDifference[] {
  const { compareValues = true, toleranceMs = 100, tolerancePercent = 20, ignoredPaths = [] } = options;
  if (![toleranceMs, tolerancePercent].every((value) => Number.isFinite(value) && value >= 0)) {
    throw new Error("Response-time tolerances must be nonnegative numbers.");
  }
  validateRegressionSnapshot(baseline);
  validateRegressionSnapshot(current);
  const patterns = ignoredPatterns(ignoredPaths);
  const ignored = (path: string[]) => patterns.some((pattern) => pattern.length <= path.length &&
    pattern.every((part, index) => part === "*" || part === path[index]));
  const differences: RegressionDifference[] = [];

  function compare(previous: JsonValue, next: JsonValue, path: string[]): void {
    if (ignored(path)) return;
    const previousType = dataType(previous);
    const currentType = dataType(next);
    const location = pointer(path);
    if (previousType !== currentType) {
      differences.push({ path: location, category: "type-changed", severity: "breaking", previous, current: next, previousType, currentType });
      return;
    }

    if (Array.isArray(previous) && Array.isArray(next)) {
      const shared = Math.min(previous.length, next.length);
      const longer = Math.max(previous.length, next.length);
      for (let index = 0; index < shared; index++) compare(previous[index], next[index], [...path, String(index)]);
      for (let index = shared; index < longer; index++) {
        if (!ignored([...path, String(index)])) {
          differences.push({ path: location, category: "array-length-changed", severity: next.length < previous.length ? "breaking" : "nonBreaking",
            previous: previous.length, current: next.length, previousType: "array", currentType: "array" });
          break;
        }
      }
      return;
    }

    if (previous !== null && typeof previous === "object" && !Array.isArray(previous) && next !== null && typeof next === "object" && !Array.isArray(next)) {
      for (const key of [...new Set([...Object.keys(previous), ...Object.keys(next)])].sort()) {
        const child = [...path, key];
        if (ignored(child)) continue;
        if (!Object.hasOwn(previous, key)) {
          differences.push({ path: pointer(child), category: "field-added", severity: "nonBreaking", current: next[key], currentType: dataType(next[key]) });
        } else if (!Object.hasOwn(next, key)) {
          differences.push({ path: pointer(child), category: "field-removed", severity: "breaking", previous: previous[key], previousType: dataType(previous[key]) });
        } else {
          compare(previous[key], next[key], child);
        }
      }
      return;
    }

    if (compareValues && previous !== next) {
      differences.push({ path: location, category: "value-changed", severity: "informational", previous, current: next, previousType, currentType });
    }
  }

  if (baseline.statusCode !== current.statusCode) {
    differences.push({ path: "HTTP status", category: "status-changed", severity: "breaking", previous: baseline.statusCode, current: current.statusCode });
  }
  const beforeFormat = encoding(baseline);
  const afterFormat = encoding(current);
  if (beforeFormat !== afterFormat) {
    differences.push({ path: "(body)", category: "format-changed", severity: "breaking", previous: beforeFormat, current: afterFormat });
  } else {
    compare(baseline.body, current.body, []);
  }
  if (current.durationMs - baseline.durationMs > Math.max(toleranceMs, baseline.durationMs * tolerancePercent / 100)) {
    differences.push({ path: "Response time (ms)", category: "response-time-degraded", severity: "breaking", previous: baseline.durationMs, current: current.durationMs });
  }
  return differences;
}
