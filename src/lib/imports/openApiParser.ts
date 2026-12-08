/**
 * Purpose: Validates OpenAPI 3.x documents and resolves bounded in-document references.
 */

import { openapiV3, openapiV31 } from "@apidevtools/openapi-schemas";
import Ajv2020 from "ajv/dist/2020";
import AjvDraft4 from "ajv-draft-04";
import { parseDocument } from "yaml";
import type { JsonValue } from "@/engine/types/request.types";

export const MAX_OPENAPI_BYTES = 128 * 1024;
const MAX_NODES = 24_000;
const MAX_DEPTH = 40;
const options = { strict: false, validateFormats: false, ownProperties: true };
const validate30 = new AjvDraft4(options).compile(openapiV3);
// Use the bundled 3.1 schema's generic Schema Object definition. Custom dialects are not loaded.
const schema31 = JSON.parse(JSON.stringify(openapiV31).replaceAll('"$dynamicRef":"#meta"', '"$ref":"#/$defs/schema"'));
const validate31 = new Ajv2020(options).compile(schema31);

export type OpenApiObject = { [key: string]: JsonValue };

export function asObject(value: JsonValue | undefined): OpenApiObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

export function parseOpenApi(source: string, format: "json" | "yaml") {
  if (new TextEncoder().encode(source).length > MAX_OPENAPI_BYTES) throw new Error("OpenAPI files are limited to 128 KiB.");

  let parsed: unknown;
  try {
    if (format === "json") {
      parsed = JSON.parse(source.replace(/^\uFEFF/, ""));
    } else {
      const document = parseDocument(source, { uniqueKeys: true, merge: false });
      if (document.errors.length || document.warnings.length) throw new Error("Invalid YAML");
      parsed = document.toJS({ maxAliasCount: 0 });
    }
  } catch {
    throw new Error(`Invalid ${format.toUpperCase()} document. YAML aliases and custom tags are unsupported.`);
  }

  const root = asObject(parsed as JsonValue);
  if (!root || typeof root.openapi !== "string" || !/^3\.[01]\.\d+$/.test(root.openapi)) {
    throw new Error("Upload an OpenAPI 3.0.x or 3.1.x document.");
  }

  function pointer(ref: JsonValue): JsonValue {
    if (typeof ref !== "string" || (ref !== "#" && !ref.startsWith("#/"))) {
      throw new Error("Only internal JSON Pointer references are supported. External files, URLs, and anchors are disabled.");
    }
    let fragment: string;
    try { fragment = decodeURIComponent(ref.slice(1)); } catch { throw new Error("An internal reference is invalid."); }
    let value: JsonValue = root!;
    for (const segment of fragment ? fragment.slice(1).split("/") : []) {
      if (/~(?![01])/.test(segment)) throw new Error("An internal reference is invalid.");
      const key = segment.replace(/~1/g, "/").replace(/~0/g, "~");
      if (!value || typeof value !== "object" || !Object.hasOwn(value, key) || (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key))) {
        throw new Error("An internal reference points to a missing value.");
      }
      value = Array.isArray(value) ? value[Number(key)] : value[key];
    }
    return value;
  }

  let nodes = 0;
  function inspect(value: JsonValue, depth: number, scoped = false) {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) throw new Error("The OpenAPI document is too complex.");
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("The document contains a non-finite number.");
    const object = asObject(value);
    const hasScope = scoped || (object !== undefined && Object.hasOwn(object, "$id"));
    if (object && Object.hasOwn(object, "$ref")) {
      if (hasScope) throw new Error("References inside a custom $id scope are unsupported.");
      pointer(object.$ref);
    }
    if (object && ("$dynamicRef" in object || "$recursiveRef" in object)) throw new Error("Dynamic and recursive reference keywords are unsupported.");
    const children = Array.isArray(value) ? value : Object.values(object ?? {});
    for (const child of children) inspect(child, depth + 1, hasScope);
  }
  inspect(root, 0);

  const validate = root.openapi.startsWith("3.0.") ? validate30 : validate31;
  if (!validate(root)) {
    const first = validate.errors?.[0];
    throw new Error(`Invalid OpenAPI document at ${first?.instancePath || "/"}: ${first?.message ?? "schema validation failed"}.`);
  }

  let expanded = 0;
  let expandedText = 0;
  function resolve(value: JsonValue, warnings: Set<string>, depth = 0, ancestors = new Set<JsonValue>()): JsonValue {
    if (typeof value === "string") expandedText += value.length;
    if (++expanded > MAX_NODES || depth > MAX_DEPTH || expandedText > MAX_OPENAPI_BYTES * 4) {
      throw new Error("The OpenAPI document expands into too many values or reference levels.");
    }
    const object = asObject(value);
    if (object && Object.hasOwn(object, "$ref")) {
      const target = pointer(object.$ref);
      if (ancestors.has(target)) {
        warnings.add("A circular reference was left out of the resolved schema. Review the request sample.");
        return {};
      }
      if (Object.keys(object).some((key) => !["$ref", "description", "summary"].includes(key))) {
        warnings.add("Properties alongside $ref were not mapped. Review the referenced schema.");
      }
      return resolve(target, warnings, depth + 1, new Set([...ancestors, target]));
    }
    if (Array.isArray(value)) return value.map((child) => resolve(child, warnings, depth + 1, ancestors));
    if (object) return Object.fromEntries(Object.entries(object).map(([key, child]) => [key, resolve(child, warnings, depth + 1, ancestors)]));
    return value;
  }

  return { root, resolve };
}
