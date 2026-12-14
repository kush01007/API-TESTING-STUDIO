/**
 * Purpose: Extracts importable operations and maps supported OpenAPI constraints to playground settings.
 */

import type { JsonDataType } from "@/engine/types/assertion.types";
import type { JsonValue } from "@/engine/types/request.types";
import type { AdvancedDraft, DraftFormField } from "@/features/workspace/advanced-draft";
import { asObject, parseOpenApi, type OpenApiObject } from "./openApiParser";

const methods = ["get", "post", "put", "patch", "delete", "head", "options", "trace"];
const types = ["string", "number", "boolean", "null", "array", "object"];
const supported = new Set(["title", "description", "type", "properties", "required", "items", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "format", "example", "examples", "default", "readOnly", "writeOnly", "deprecated"]);

export interface ImportedField {
  field: string;
  required?: boolean;
  nonEmpty?: boolean;
  expectedType?: JsonDataType;
  email?: boolean;
  min?: number;
  max?: number;
}

export interface ImportedParameter {
  name: string;
  location: string;
  required: boolean;
  description?: string;
  value?: string;
  generated?: boolean;
}

export interface ImportedOperation {
  path: string;
  method: string;
  description?: string;
  servers: string[];
  parameters: ImportedParameter[];
  responseStatuses: string[];
  successStatus?: number;
  invalidStatus?: number;
  requestSchema?: JsonValue;
  body?: JsonValue;
  advancedBody?: AdvancedDraft;
  contentType?: string;
  bodySource?: string;
  fields: ImportedField[];
  warnings: string[];
}

function schemaType(schema: OpenApiObject): JsonDataType | undefined {
  if (schema.type === "integer") return "number";
  if (typeof schema.type === "string" && types.includes(schema.type)) return schema.type as JsonDataType;
  if (schema.type === undefined && asObject(schema.properties)) return "object";
}

function documentedExample(data: OpenApiObject): { value: JsonValue; source: string } | undefined {
  if (data.example !== undefined) return { value: data.example, source: "Documented example" };
  const example = Array.isArray(data.examples) ? data.examples[0]
    : Object.values(asObject(data.examples) ?? {}).map((item) => asObject(item)?.value).find((value) => value !== undefined);
  if (example !== undefined) return { value: example, source: "Documented example" };
  if (data.default !== undefined) return { value: data.default, source: "Documented default" };
}

function makeSample(input: JsonValue | undefined, budget = { remaining: 1000, text: 24_000 }): JsonValue | undefined {
  const schema = asObject(input);
  if (!schema || --budget.remaining < 0) return undefined;
  const example = documentedExample(schema);
  const supplied = example ? example.value : schema.const !== undefined ? schema.const : Array.isArray(schema.enum) ? schema.enum[0] : undefined;
  if (supplied !== undefined) {
    budget.text -= JSON.stringify(supplied).length;
    return budget.text >= 0 ? supplied : undefined;
  }
  // Leave unfamiliar constraints for review instead of generating a value that could violate them.
  if (Object.keys(schema).some((key) => !supported.has(key) && !key.startsWith("x-") &&
      !["additionalProperties", "minProperties", "maxProperties"].includes(key))) return undefined;
  if (schema.format !== undefined && schema.format !== "email") return undefined;

  switch (schemaType(schema)) {
    case "object": {
      const values: [string, JsonValue][] = [];
      const properties = asObject(schema.properties) ?? {};
      const required = Array.isArray(schema.required) ? schema.required : [];
      for (const [field, child] of Object.entries(properties)) {
        if (asObject(child)?.readOnly === true) continue;
        budget.text -= field.length;
        const value = makeSample(child, budget);
        if (value !== undefined) values.push([field, value]);
        else if (required.includes(field)) return undefined;
      }
      if (required.some((field) => typeof field !== "string" || !Object.hasOwn(properties, field))) return undefined;
      if ((typeof schema.minProperties === "number" && values.length < schema.minProperties) ||
          (typeof schema.maxProperties === "number" && values.length > schema.maxProperties)) return undefined;
      return Object.fromEntries(values);
    }
    case "array": {
      const length = typeof schema.minItems === "number" ? schema.minItems : 0;
      if (!Number.isInteger(length) || length < 0 || length > 256 || (typeof schema.maxItems === "number" && length > schema.maxItems)) return undefined;
      const values: JsonValue[] = [];
      for (let i = 0; i < length; i++) {
        const value = makeSample(schema.items, budget);
        if (value === undefined) return undefined;
        values.push(value);
      }
      return values;
    }
    case "string": {
      const min = typeof schema.minLength === "number" ? schema.minLength : 0;
      const max = typeof schema.maxLength === "number" ? schema.maxLength : Infinity;
      if (!Number.isInteger(min) || min < 0 || min > 256 || max < min) return undefined;
      budget.text -= Math.max(6, min);
      if (budget.text < 0) return undefined;
      if (schema.format === "email") return max < 5 ? undefined : "a".repeat(Math.max(1, min - 4)) + "@b.c";
      return "sample".slice(0, max).padEnd(min, "a");
    }
    case "number": {
      let min = typeof schema.minimum === "number" ? schema.minimum : -Infinity;
      let max = typeof schema.maximum === "number" ? schema.maximum : Infinity;
      if (schema.type === "integer") { min = Math.ceil(min); max = Math.floor(max); }
      return min <= max ? Math.min(max, Math.max(min, 0)) : undefined;
    }
    case "boolean": return true;
    case "null": return null;
  }
}

function reviewSchema(value: JsonValue | undefined, warnings: Set<string>, nested = false) {
  const schema = asObject(value);
  if (!schema) {
    if (typeof value === "boolean") warnings.add("Boolean schemas are not mapped to test rules.");
    return;
  }
  for (const key of Object.keys(schema)) {
    if (!supported.has(key) && !key.startsWith("x-")) warnings.add(`Schema constraint ${key} requires manual review.`);
  }
  if (schema.format !== undefined && schema.format !== "email") warnings.add(`Format ${String(schema.format)} requires manual review.`);
  if (schema.type !== undefined && !schemaType(schema)) warnings.add("Union and custom data types are not mapped to test rules.");
  if (schema.type === "integer") warnings.add("Integer fields use the number type. Fractional-input rejection is not generated.");
  if ((nested && schema.properties) || schema.items) warnings.add("Nested properties and array item constraints are not mapped to field tests.");
  for (const field of Object.values(asObject(schema.properties) ?? {})) reviewSchema(field, warnings, true);
  if (schema.items !== undefined) reviewSchema(schema.items, warnings, true);
}

function mapFields(schema: OpenApiObject | undefined, warnings: Set<string>): ImportedField[] {
  if (!schema || schemaType(schema) !== "object") return [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(asObject(schema.properties) ?? {}).flatMap(([field, input]) => {
    const property = asObject(input);
    if (property?.readOnly === true) return [];
    const rule: ImportedField = { field, required: required.includes(field) };
    if (!property) return [rule];
    rule.expectedType = schemaType(property);
    rule.email = rule.expectedType === "string" && property.format === "email";
    if (rule.expectedType === "object" && typeof property.minProperties === "number" && property.minProperties > 0) rule.nonEmpty = true;
    if (rule.expectedType === "number") {
      if (typeof property.minimum === "number" && property.exclusiveMinimum !== true && typeof property.exclusiveMinimum !== "number") rule.min = property.type === "integer" ? Math.ceil(property.minimum) : property.minimum;
      if (typeof property.maximum === "number" && property.exclusiveMaximum !== true && typeof property.exclusiveMaximum !== "number") rule.max = property.type === "integer" ? Math.floor(property.maximum) : property.maximum;
    }
    if (rule.expectedType === "string" || rule.expectedType === "array") {
      const min = rule.expectedType === "string" ? property.minLength : property.minItems;
      const max = rule.expectedType === "string" ? property.maxLength : property.maxItems;
      if (min === 1) {
        rule.nonEmpty = true;
        warnings.add("A minimum length of 1 is represented by a non-empty rule to avoid a duplicate empty-value case.");
      } else if (typeof min === "number" && Number.isInteger(min) && min >= 0 && min <= 256) rule.min = min;
      else if (min !== undefined) warnings.add("A minimum length outside the playground limit was left for manual review.");
      if (typeof max === "number" && Number.isInteger(max) && max >= 0 && max <= 256) rule.max = max;
      else if (max !== undefined) warnings.add("A maximum length outside the playground limit was left for manual review.");
    }
    return [rule];
  });
}

function advancedBody(contentType: string, body: JsonValue | undefined, schema: OpenApiObject | undefined, warnings: Set<string>): AdvancedDraft {
  if (contentType === "application/octet-stream") {
    warnings.add("Select a local file for the imported binary request.");
    return { mode: "binary", binary: {} };
  }
  if (contentType === "application/x-www-form-urlencoded" || contentType === "multipart/form-data") {
    const entries = asObject(body) ?? {};
    const properties = asObject(schema?.properties) ?? {};
    const keys = [...new Set([...Object.keys(properties), ...Object.keys(entries)])];
    if (keys.length > 100) warnings.add("Only the first 100 form fields were imported.");
    const fields: DraftFormField[] = [];
    const files: { key: string }[] = [];
    for (const key of keys.slice(0, 100)) {
      const property = asObject(properties[key]);
      const value = entries[key] ?? makeSample(properties[key]);
      if (contentType === "multipart/form-data" && property?.format === "binary") files.push({ key });
      else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") fields.push({ key, value: String(value) });
      else warnings.add("Review non-scalar form fields and custom encodings before sending.");
    }
    if (files.length) warnings.add("Select local files for the imported multipart file fields.");
    return contentType === "multipart/form-data" ? { mode: "multipart", multipart: [...fields, ...files] } : { mode: "form", form: fields };
  }
  const mode = contentType === "text/html" ? "html" : contentType.endsWith("xml") ? "xml" : "text";
  if (typeof body !== "string") warnings.add("Supply a text example in the imported request body.");
  return { mode, text: { [mode]: typeof body === "string" ? body : "" } };
}

const workbenchMedia = ["text/plain", "application/xml", "text/xml", "text/html", "application/x-www-form-urlencoded", "multipart/form-data", "application/octet-stream"];

export function importOperations(source: string, format: "json" | "yaml", advanced = false): ImportedOperation[] {
  const { root, resolve } = parseOpenApi(source, format);
  const operations: ImportedOperation[] = [];
  let previewLength = 0;
  for (const [path, value] of Object.entries(asObject(root.paths) ?? {})) {
    if (!path.startsWith("/")) continue;
    const pathWarnings = new Set<string>();
    const item = asObject(asObject(value)?.$ref !== undefined ? resolve(value, pathWarnings) : value);
    if (!item) continue;
    for (const method of methods) {
      const operation = asObject(item[method]);
      if (!operation) continue;
      if (operations.length >= 100) throw new Error("Import at most 100 operations at a time.");
      const warnings = new Set(pathWarnings);
      const declaredServers = [operation.servers, item.servers, root.servers].find((list) => Array.isArray(list) && list.length);
      const servers = Array.isArray(declaredServers) ? declaredServers.flatMap((server) => {
        const data = asObject(server);
        if (typeof data?.url !== "string") return [];
        return [data.url.replace(/\{([^{}]+)\}/g, (_, name: string) => {
          const fallback = asObject(asObject(data.variables)?.[name])?.default;
          return typeof fallback === "string" ? fallback : `{${name}}`;
        })];
      }) : [];

      const parameters = new Map<string, ImportedParameter>();
      for (const list of [item.parameters, operation.parameters]) {
        if (!Array.isArray(list)) continue;
        for (const candidate of list) {
          const parameter = asObject(resolve(candidate, warnings));
          if (typeof parameter?.name !== "string" || typeof parameter.in !== "string") continue;
          const schema = asObject(parameter.schema);
          const documented = documentedExample(parameter) ?? (schema && documentedExample(schema));
          const sample = documented ? documented.value : makeSample(schema);
          const scalar = typeof sample === "string" || typeof sample === "number" || typeof sample === "boolean";
          const supportedLocation = ["path", "query", "header"].includes(parameter.in) || advanced && parameter.in === "cookie";
          const standardStyle = parameter.in === "query" || parameter.in === "cookie" ? "form" : "simple";
          const canPrefill = scalar && supportedLocation && (parameter.style === undefined || parameter.style === standardStyle);
          if (!canPrefill) warnings.add(advanced ? "Some parameters need manual entry. Only scalar values with the default serialization can be prefilled."
            : "Some parameters require manual entry. Only simple scalar path, query, and header values are prefilled.");
          parameters.set(`${parameter.in}:${parameter.in === "header" ? parameter.name.toLowerCase() : parameter.name}`, {
            name: parameter.name, location: parameter.in, required: parameter.required === true,
            description: typeof parameter.description === "string" ? parameter.description : undefined,
            value: canPrefill ? String(sample) : undefined, generated: canPrefill && !documented,
          });
        }
      }

      const requestBody = operation.requestBody === undefined ? undefined : asObject(resolve(operation.requestBody, warnings));
      const content = asObject(requestBody?.content);
      const contentType = content?.["application/json"] ? "application/json" : advanced
        ? workbenchMedia.find((type) => content?.[type] !== undefined) : undefined;
      const media = contentType ? asObject(content?.[contentType]) : undefined;
      const json = contentType === "application/json";
      if (requestBody && !media) warnings.add(advanced ? "The operation uses an unrecognized body format. Configure its body manually."
        : "This operation has no application/json request body to prefill.");
      if (advanced && content && Object.keys(content).length > 1 && contentType) warnings.add("One documented media type is prefilled. Review alternatives before sending.");
      if (Object.values(asObject(media?.examples) ?? {}).some((example) => asObject(example)?.externalValue !== undefined)) warnings.add("External examples are not loaded.");
      reviewSchema(media?.schema, warnings);
      const schema = asObject(media?.schema);
      const documented = (media && documentedExample(media)) ?? (schema && documentedExample(schema));
      const body = documented ? documented.value : json ? makeSample(media?.schema) : undefined;
      const bodyDraft = contentType && !json ? advancedBody(contentType, body, schema, warnings) : undefined;
      if (json && schema && schemaType(schema) !== "object") warnings.add("Field tests require a top-level object schema.");
      if (json && media && body === undefined) warnings.add("Provide a valid JSON sample before generating body tests.");
      const fields = json ? mapFields(schema, warnings) : [];
      const sampleObject = asObject(body);
      if (fields.some(({ field }) => !sampleObject || !Object.hasOwn(sampleObject, field))) {
        warnings.add("Some schema fields are absent from the sample. Add valid values for those fields before generating their tests.");
      }
      const responseStatuses = Object.keys(asObject(operation.responses) ?? {}).filter((key) => !key.startsWith("x-"));
      const success = responseStatuses.filter((key) => /^2\d{2}$/.test(key));
      const errors = responseStatuses.filter((key) => /^[45](?:\d{2}|XX)$/.test(key) || key === "default");
      const successStatus = success.length === 1 && !responseStatuses.includes("2XX") ? Number(success[0]) : undefined;
      const invalidStatus = errors.length === 1 && ["400", "422"].includes(errors[0]) ? Number(errors[0]) : undefined;
      if (successStatus === undefined || invalidStatus === undefined) warnings.add("Choose expected statuses where the specification is missing or ambiguous.");
      const imported: ImportedOperation = {
        path, method: method.toUpperCase(), servers, parameters: [...parameters.values()], responseStatuses,
        description: typeof operation.description === "string" ? operation.description : typeof operation.summary === "string" ? operation.summary : undefined,
        successStatus, invalidStatus, requestSchema: media?.schema, body: json ? body : undefined,
        ...(advanced && { advancedBody: bodyDraft, contentType }),
        bodySource: documented?.source ?? (body !== undefined ? "Generated sample" : undefined), fields, warnings: [...warnings],
      };
      previewLength += JSON.stringify(imported).length;
      if (previewLength > 1024 * 1024) throw new Error("The expanded operation preview is too large.");
      operations.push(imported);
    }
  }
  if (operations.length === 0) throw new Error("The specification has no importable HTTP operations.");
  return operations;
}
