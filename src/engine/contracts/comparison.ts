/** Purpose: Compares operation input and output guarantees without evaluating untrusted code. */

import { listOf, objectOf, stable, type Change, type Operation, type Schema, type Severity, type Snapshot } from "./model";
import type { JsonValue } from "../types/request.types";

const equal = (a: unknown, b: unknown) => stable(a) === stable(b);
const keys = (a: object, b: object) => [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
const lower = new Set(["minimum", "exclusiveMinimum", "minLength", "minProperties", "minItems"]);
const upper = new Set(["maximum", "exclusiveMaximum", "maxLength", "maxProperties", "maxItems"]);
const annotations = ["description", "summary", "title", "deprecated"];

export function compareContracts(old: Snapshot, next: Snapshot): Change[] {
  const changes: Change[] = [];
  let operation = "Contract";
  function note(path: string, severity: Severity, rule: string, reason: string, before?: JsonValue, after?: JsonValue) {
    if (changes.length >= 2500) throw new Error("The comparison exceeds 2,500 changes. Compare smaller specifications.");
    changes.push({ operation, path, severity, rule, reason, before, after });
  }
  function schema(path: string, old: Schema, next: Schema, output: boolean) {
    if (equal(old, next)) return;
    const a = objectOf(old), b = objectOf(next);
    const narrowed = output ? "Compatible" : "Breaking";
    const widened = output ? "Breaking" : "Compatible";
    const direction = output ? "A new response value may be rejected by consumers." : "Previously valid input may be rejected.";
    const change = (key: string, tighter: boolean, before: JsonValue, after: JsonValue) =>
      note(path + "." + key, tighter ? narrowed : widened, key, tighter !== output ? direction : "The change preserves the previous compatibility direction.", before, after);
    if (typeof old === "boolean" || typeof next === "boolean") return note(path, "Review", "schema", "Boolean schemas need a compatibility review.", old, next);
    const p = objectOf(a.properties), q = objectOf(b.properties);
    const required = new Set(listOf(a.required)), newRequired = new Set(listOf(b.required));
    for (const name of keys(p, q)) {
      const field = path + "." + name;
      if (!Object.hasOwn(p, name)) {
        const mandatory = newRequired.has(name);
        note(field, output ? a.additionalProperties === false ? "Breaking" : "Review" : mandatory ? "Breaking" : "Compatible",
          "field-added", output ? "Consumers may reject a new field." : mandatory ? "Clients must supply a new field." : "The new input is optional.", undefined, q[name]);
      } else if (!Object.hasOwn(q, name)) {
        note(field, output ? "Breaking" : b.additionalProperties === false ? "Breaking" : "Review",
          "field-removed", output ? "Consumers may rely on this field." : "The server may reject or ignore this input.", p[name]);
      } else {
        if (required.has(name) !== newRequired.has(name)) note(field, newRequired.has(name) ? narrowed : widened,
          "required", newRequired.has(name) ? "The field is now required." : "The field is no longer guaranteed.", required.has(name), newRequired.has(name));
        schema(field, p[name] as Schema, q[name] as Schema, output);
      }
    }
    for (const key of keys(a, b)) {
      const before = a[key], after = b[key];
      if (equal(before, after) || key === "properties" || key === "required") continue;
      if (annotations.includes(key)) note(path + "." + key, "Informational", key, "Documentation or deprecation changed.", before, after);
      else if (key === "items" && before !== undefined && after !== undefined) schema(path + "[]", before as Schema, after as Schema, output);
      else if (key === "enum" || key === "type") {
        const values = (value: JsonValue) => new Set((Array.isArray(value) ? value : [value]).map(stable));
        const left = values(before), right = values(after);
        const removed = [...left].some((item) => !right.has(item)), added = [...right].some((item) => !left.has(item));
        if (before === undefined || after === undefined) change(key, before === undefined, before, after);
        else if (key === "type" && before === "number" && after === "integer") change(key, true, before, after);
        else if (key === "type" && before === "integer" && after === "number") change(key, false, before, after);
        else if (removed && added && key === "type") note(path + ".type", "Breaking", "type", "Previously supported types changed.", before, after);
        else if (removed || added) change(key, output ? !added : removed, before, after);
      } else if (lower.has(key) || upper.has(key)) {
        if (typeof before === "boolean" || typeof after === "boolean") note(path + "." + key, "Review", key, "Check the changed exclusive bound.", before, after);
        else change(key, before === undefined || after !== undefined && (lower.has(key) ? Number(after) > Number(before) : Number(after) < Number(before)), before, after);
      } else if (key === "nullable" || key === "uniqueItems" || key === "additionalProperties" && [before, after].every((v) => v === undefined || typeof v === "boolean")) {
        const restricted = (value: JsonValue) => key === "uniqueItems" ? value === true : key === "nullable" ? value !== true : value === false;
        if (restricted(before) !== restricted(after)) change(key, restricted(after), before, after);
      } else note(path + "." + key, "Review", key, "Check how the changed constraint or composition affects callers.", before, after);
    }
    if (!equal(a.required, b.required) && [...required, ...newRequired].some((name) => !(String(name) in p) && !(String(name) in q))) {
      note(path + ".required", "Review", "required", "A required property has no declared schema.", a.required, b.required);
    }
  }
  function parameters(path: string, a: Operation["parameters"], b: Operation["parameters"], output: boolean) {
    const index = (items: Operation["parameters"]) => Object.fromEntries(items.map((item) => [item.location + "." + (item.location === "header" ? item.name.toLowerCase() : item.name), item]));
    const left = index(a), right = index(b);
    for (const key of keys(left, right)) {
      const old = left[key], next = right[key], field = path + "." + key;
      if (!old || !next) note(field, !next ? output ? "Breaking" : "Review" : next.required && !output ? "Breaking" : "Compatible",
        old ? "parameter-removed" : "parameter-added", old ? "Check consumers of the removed parameter." : next.required ? "A new required parameter was declared." : "An optional parameter was added.", old?.schema, next?.schema);
      else {
        if (old.required !== next.required) note(field, next.required !== output ? "Breaking" : "Compatible",
          "required", "Parameter presence requirements changed.", old.required, next.required);
        if (old.style !== next.style || old.explode !== next.explode) note(field, "Review", "serialization", "Parameter encoding changed.");
        schema(field, old.schema, next.schema, output);
      }
    }
  }
  function media(path: string, left: Operation["content"], right: Operation["content"], output: boolean) {
    for (const name of keys(left, right)) {
      const a = left[name], b = right[name];
      if (a === undefined || b === undefined) note(path + "." + name, name.includes("*") ? "Review" : output || b === undefined ? "Breaking" : "Compatible",
        "content-type", output ? "Response representations changed." : "The accepted request media types changed.", a, b);
      else schema(path + "." + name, a, b, output);
    }
  }
  if (old.dialect !== next.dialect) note("openapi", "Review", "dialect", "Recheck dialect-specific validation.", old.dialect, next.dialect);
  if (old.description !== next.description) note("description", "Informational", "documentation", "Contract description changed.", old.description, next.description);
  const left = Object.fromEntries(old.operations.map((item) => [item.key, item]));
  const right = Object.fromEntries(next.operations.map((item) => [item.key, item]));
  for (const key of keys(left, right)) {
    operation = key;
    const a = left[key], b = right[key];
    if (!a || !b) {
      const renamed = (a ? next : old).operations.some((item) => item.path === (a ?? b).path);
      note("operation", a ? "Breaking" : "Compatible", renamed ? "method" : "endpoint",
        a ? "The previous method and route are no longer available." : "A new operation is available.", a?.key, b?.key);
      continue;
    }
    if (a.unsupported.length || b.unsupported.length) note("operation", "Review", "unsupported", "Unsupported features prevent a complete compatibility assessment.", a.unsupported, b.unsupported);
    if (a.description !== b.description) note("description", "Informational", "documentation", "Operation documentation changed.", a.description, b.description);
    if (a.deprecated !== b.deprecated) note("deprecated", "Informational", "deprecated", "Deprecation changed.", a.deprecated, b.deprecated);
    const requiresAuth = (op: Operation) => op.security.length > 0 && op.security.every((group) => group.length > 0);
    if (!equal(a.security, b.security)) note("security", !requiresAuth(a) && requiresAuth(b) ? "Breaking" : !requiresAuth(b) ? "Compatible" : "Review",
      "authentication", "Credential requirements changed. Verify permitted authentication alternatives.", JSON.stringify(a.security), JSON.stringify(b.security));
    parameters("request", a.parameters, b.parameters, false);
    if (a.required !== b.required) note("request.body", b.required ? "Breaking" : "Compatible", "required", "Body requirements changed.", a.required, b.required);
    media("request.body", a.content, b.content, false);
    for (const status of keys(a.responses, b.responses)) {
      const x = a.responses[status], y = b.responses[status];
      const path = "response." + status;
      if (!x || !y) note(path, status === "default" || status.includes("XX") || a.responses.default || b.responses.default ? "Review" : "Breaking",
        "status", "The response status set changed. Check client handling and fallback rules.", x && status, y && status);
      else {
        if (x.description !== y.description) note(path + ".description", "Informational", "documentation", "Response description changed.", x.description, y.description);
        parameters(path, x.headers, y.headers, true);
        media(path, x.content, y.content, true);
      }
    }
  }
  return changes;
}
