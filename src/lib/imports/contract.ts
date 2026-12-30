/** Purpose: Builds safe, immutable operation snapshots from validated local OpenAPI documents. */

import { parseOpenApi } from "./openApiParser";
import { listOf, mediaType, objectOf, type AuthRule, type Media, type Operation, type Parameter, type Schema, type Snapshot } from "@/engine/contracts/model";
import type { JsonValue } from "@/engine/types/request.types";
import { validateDefinition } from "@/engine/contracts/validation";

const methods = new Set(["get", "post", "put", "delete", "patch", "head", "options", "trace"]);
const annotations = new Set(["title", "description", "deprecated", "readOnly", "writeOnly"]);
const keywords = new Set(["type", "enum", "const", "required", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
  "multipleOf", "minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties", "uniqueItems", "nullable",
  "format", "pattern", "properties", "additionalProperties", "items", "allOf", "anyOf", "oneOf", "not"]);
const text = (value: unknown) => typeof value === "string" ? value.slice(0, 1000) : "";

export function parseContract(source: string, format: "json" | "yaml"): Snapshot {
  const { root, resolve } = parseOpenApi(source, format);
  const dialect = String(root.openapi).startsWith("3.0.") ? "3.0" : "3.1";
  const warnings = new Set<string>();
  const operations: Operation[] = [];
  const schemes = objectOf(objectOf(root.components).securitySchemes);
  let schemaCount = 0;
  const paths = objectOf(root.paths);
  if (root.jsonSchemaDialect || root.webhooks) warnings.add("Custom dialects and webhooks require review.");
  for (const [path, value] of Object.entries(paths)) {
    if (path.startsWith("x-")) continue;
    if (path.length > 500 || /[?#\s]/.test(path)) throw new Error("Use route templates without query strings or fragments.");
    const item = objectOf(resolve(value, warnings));
    for (const [verb, raw] of Object.entries(item)) {
      if (!methods.has(verb)) continue;
      if (operations.length >= 150) throw new Error("Import at most 150 operations in a contract.");
      const op = objectOf(raw);
      const method = verb.toUpperCase();
      const unsupported = new Set<string>();
      if (root.jsonSchemaDialect || op.callbacks || /[{}]/.test(path.replace(/\{[\w.-]+\}/g, ""))) unsupported.add("Unsupported dialect, callback or route template.");
      function schema(value: JsonValue, depth = 0): Schema {
        if (depth > 14 || ++schemaCount > 1800) throw new Error("Use at most 1,800 schema nodes and 14 levels of nesting.");
        if (typeof value === "boolean") return value;
        const result: Record<string, JsonValue> = Object.create(null);
        for (const [key, child] of Object.entries(objectOf(value))) {
          if (key === "example" || key === "examples" || key === "default" || key.startsWith("x-")) continue;
          if (annotations.has(key)) { result[key] = typeof child === "string" ? text(child) : child; continue; }
          if (key === "enum" && listOf(child).length > 100) throw new Error("Use at most 100 enum values per field.");
          if (!keywords.has(key)) { unsupported.add("Unsupported schema keyword: " + key.slice(0, 64)); continue; }
          if (key === "properties") {
            result[key] = Object.fromEntries(Object.entries(objectOf(child)).map(([name, property]) => {
              if (["__proto__", "prototype", "constructor"].includes(name)) throw new Error("Reserved property names are unsupported.");
              return [name, schema(property, depth + 1)];
            }));
          } else if (["items", "additionalProperties", "not"].includes(key)) result[key] = schema(child, depth + 1);
          else if (["oneOf", "anyOf", "allOf"].includes(key)) {
            if (listOf(child).length > 8) throw new Error("Use up to eight alternatives per composition.");
            result[key] = listOf(child).map((entry) => schema(entry, depth + 1));
          } else if (key === "pattern" && (typeof child !== "string" || child.length > 128 || /[()|]|\\[1-9]|[+*{?][^\]]*[+*{?]/.test(child) || /\{\d{4,}/.test(child))) {
            unsupported.add("Complex regular expressions require manual review.");
          } else if (key === "format" && !["date", "date-time", "email", "uuid", "int32", "int64", "float", "double", "password", "binary", "byte"].includes(String(child))) {
            unsupported.add("Unsupported format: " + text(child).slice(0, 60));
          } else if (key === "nullable" && dialect === "3.1") unsupported.add("Use a null type in OpenAPI 3.1.");
          else result[key] = child;
        }
        return result;
      }
      function media(value: JsonValue): Media {
        return Object.fromEntries(Object.entries(objectOf(value)).map(([type, definition]) => {
          const body = objectOf(definition);
          if (!Object.hasOwn(body, "schema")) unsupported.add("Missing body schema for " + type);
          return [mediaType(type), schema(body.schema ?? {})];
        }));
      }
      function parameter(value: JsonValue, header?: string): Parameter {
        const item = objectOf(value);
        const location = header ? "header" : String(item.in);
        const name = header ?? String(item.name);
        if (item.schema === undefined || item.style && item.style !== (location === "query" || location === "cookie" ? "form" : "simple")) unsupported.add("Unsupported parameter serialization: " + name);
        return { location, name, required: item.required === true, schema: schema(item.schema ?? {}),
          ...(typeof item.style === "string" && { style: item.style }), ...(typeof item.explode === "boolean" && { explode: item.explode }) };
      }
      const parameters = new Map<string, Parameter>();
      for (const group of [item.parameters, op.parameters]) {
        const seen = new Set<string>();
        for (const raw of listOf(group)) {
          const param = parameter(raw);
          const key = param.location + ":" + (param.location === "header" ? param.name.toLowerCase() : param.name);
          if (seen.has(key)) throw new Error("Duplicate parameter in " + method + " " + path);
          seen.add(key);
          parameters.set(key, param);
        }
      }
      for (const name of path.matchAll(/\{([\w.-]+)\}/g)) if (!parameters.get("path:" + name[1])?.required) {
        unsupported.add("Missing required path parameter declaration: " + name[1]);
      }
      const body = objectOf(op.requestBody);
      const responses = Object.fromEntries(Object.entries(objectOf(op.responses)).filter(([status]) => !status.startsWith("x-")).map(([status, value]) => {
        const rule = objectOf(value);
        return [status, { headers: Object.entries(objectOf(rule.headers)).map(([name, header]) => parameter(header, name)),
          content: media(rule.content), description: text(rule.description) }];
      }));
      if (!Object.keys(responses).length) unsupported.add("No documented responses.");
      const security = listOf(op.security ?? root.security).map((group) => Object.keys(objectOf(group)).map((name): AuthRule => {
        const scheme = objectOf(resolve(schemes[name] ?? {}, warnings));
        const type = String(scheme.type === "http" ? scheme.scheme : scheme.type).toLowerCase();
        if (!["apikey", "bearer", "basic", "oauth2", "openidconnect"].includes(type)) unsupported.add("Unsupported authentication scheme.");
        return { type, name: text(scheme.name), location: text(scheme.in) };
      }));
      const operation = { key: method + " " + path, method, path, deprecated: op.deprecated === true,
        description: [text(op.summary), text(op.description)].join(" ").trim(), parameters: [...parameters.values()],
        required: body.required === true, content: media(body.content), responses, security, unsupported: [...unsupported] };
      if (operation.parameters.length > 64 || Object.keys(operation.responses).length > 48) throw new Error("Use up to 64 parameters and 48 responses per operation.");
      validateDefinition(operation, dialect);
      operations.push(operation);
    }
  }
  if (!operations.length) throw new Error("The specification has no usable HTTP operations.");
  if (warnings.size) throw new Error("Recursive references or reference siblings require a simplified local specification.");
  const snapshot: Snapshot = { dialect, description: text(objectOf(root.info).description), operations, warnings: [...warnings] };
  if (JSON.stringify(snapshot).length > 384 * 1024) throw new Error("The resolved contract exceeds the snapshot limit.");
  return snapshot;
}
