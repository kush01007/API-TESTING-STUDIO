/** Purpose: Applies Playground limits before validating or compiling supplied response assertions. */

import type { AssertionDefinition } from "@/engine/types/assertion.types";
import { validateTestDefinition } from "@/engine/validators/testDefinitionValidator";
import { invalid, isObject, type Validation } from "./playground-server";
import { MAX_PLAYGROUND_ASSERTIONS } from "./playground-test-config";

const schemaMaps = ["properties", "definitions", "$defs", "dependencies"];
const childSchemas = ["items", "additionalItems", "additionalProperties", "contains", "propertyNames", "not", "if", "then", "else", "allOf", "anyOf", "oneOf"];
const draft7 = "http://json-schema.org/draft-07/schema";

function fitsLimits(value: unknown, depth = 0, count = { nodes: 0 }): boolean {
  if (depth > 24 || ++count.nodes > 1000) return false;
  if (Array.isArray(value)) return value.every((child) => fitsLimits(child, depth + 1, count));
  return !isObject(value) || Object.values(value).every((child) => fitsLimits(child, depth + 1, count));
}

function schemaPolicy(schema: unknown): string | undefined {
  if (!isObject(schema)) return;
  if (schema.$ref !== undefined && (typeof schema.$ref !== "string" || !/^#\/(?:definitions|\$defs)\/[^/%]+$/.test(schema.$ref))) {
    return "Use a local reference to a named definition, such as #/definitions/item.";
  }
  if (schema.$schema !== undefined && schema.$schema !== draft7 && schema.$schema !== draft7 + "#") {
    return "Only the built-in draft-07 schema dialect is supported.";
  }
  if (schema.$id !== undefined || schema.$async !== undefined || schema.$data !== undefined) {
    return "Schema IDs, asynchronous schemas, and data references are unavailable in the Playground.";
  }
  if (schema.pattern !== undefined || schema.patternProperties !== undefined) {
    return "Regular expression keywords are unavailable in Playground response schemas.";
  }
  // Walk only schema slots. Example values and property names are data, even if named $ref or pattern.
  const maps = schemaMaps.flatMap((key) => isObject(schema[key]) ? Object.values(schema[key]) : []);
  const children = childSchemas.flatMap((key) => Array.isArray(schema[key]) ? schema[key] : [schema[key]]);
  for (const child of [...maps, ...children]) {
    const problem = schemaPolicy(child);
    if (problem) return problem;
  }
}

export function checkPlaygroundAssertions(value: unknown, request: unknown, allowEmpty = false): Validation<AssertionDefinition[]> {
  if (!Array.isArray(value) || value.length > MAX_PLAYGROUND_ASSERTIONS) {
    return invalid(`Supply a list of up to ${MAX_PLAYGROUND_ASSERTIONS} response assertions.`);
  }
  if (value.length === 0) return allowEmpty ? { ok: true, value: [] } : invalid("Add at least one response assertion.");
  for (const [index, assertion] of value.entries()) {
    const prefix = `Assertion ${index + 1}.`;
    if (!fitsLimits(assertion)) return invalid(`${prefix} The assertion is too deeply nested or too large.`);
    if (isObject(assertion) && assertion.type === "schema") {
      const policy = schemaPolicy(assertion.schema);
      if (policy) return invalid(`${prefix} Invalid JSON Schema. ${policy}`);
    }
  }
  const problems = validateTestDefinition({ id: "response-assertions", name: "Response assertions", request, assertions: value });
  if (problems.length) return invalid(problems.join(" "));
  return { ok: true, value: value as AssertionDefinition[] };
}
