/** Purpose: Validates captured HTTP evidence against OpenAPI 3.0 and 3.1 operation schemas. */

import Ajv, { type ValidateFunction } from "ajv";
import Ajv2020 from "ajv/dist/2020";
import type { HttpRequest, JsonValue } from "../types/request.types";
import type { HttpResponse } from "../types/response.types";
import { listOf, mediaType, objectOf, stable, templateMatch, type Issue, type Media, type Operation, type Parameter, type Schema, type Snapshot, type Validation } from "./model";

const options = { strict: false, ownProperties: true, allErrors: false, validateFormats: true, code: { optimize: false } };
const validators = new Map<string, ValidateFunction>();
const date = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const formats = {
  date, "date-time": (v: string) => date(v.slice(0, 10)) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(v) && Number.isFinite(Date.parse(v)),
  email: (v: string) => v.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v),
  uuid: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
  byte: (v: string) => v.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(v),
  int32: { type: "number" as const, validate: (v: number) => Number.isInteger(v) && v >= -2147483648 && v <= 2147483647 },
  int64: { type: "number" as const, validate: Number.isSafeInteger },
  float: true as const, double: true as const, password: true as const, binary: true as const,
};

function prepare(schema: Schema, dialect: Snapshot["dialect"], response: boolean): Schema {
  if (typeof schema === "boolean") return schema;
  const copy = { ...schema };
  const props = objectOf(schema.properties);
  if (schema.properties) {
    copy.properties = Object.fromEntries(Object.entries(props).map(([key, value]) => [key, prepare(value as Schema, dialect, response)]));
    if (schema.required) copy.required = listOf(schema.required).filter((key) => !objectOf(props[String(key)])[response ? "writeOnly" : "readOnly"]);
  }
  for (const key of ["items", "additionalProperties", "not"]) if (key in schema) copy[key] = prepare(schema[key] as Schema, dialect, response);
  for (const key of ["oneOf", "anyOf", "allOf"]) if (key in schema) copy[key] = listOf(schema[key]).map((item) => prepare(item as Schema, dialect, response));
  if (dialect === "3.0") {
    for (const bound of ["Minimum", "Maximum"]) {
      const exclusive = "exclusive" + bound;
      const inclusive = bound.toLowerCase();
      if (copy[exclusive] === true && typeof copy[inclusive] === "number") {
        copy[exclusive] = copy[inclusive];
        delete copy[inclusive];
      } else if (typeof copy[exclusive] === "boolean") delete copy[exclusive];
    }
  }
  return copy;
}

function validator(schema: Schema, dialect: Snapshot["dialect"], response: boolean) {
  const key = dialect + "/" + response + "/" + stable(schema);
  const cached = validators.get(key);
  if (cached) return cached;
  const ajv = dialect === "3.1" ? new Ajv2020(options) : new Ajv(options);
  for (const [name, format] of Object.entries(formats)) ajv.addFormat(name, format);
  const validate = ajv.compile(prepare(schema, dialect, response));
  if (validators.size >= 96) validators.delete(validators.keys().next().value!);
  validators.set(key, validate);
  return validate;
}

export function validateDefinition(operation: Operation, dialect: Snapshot["dialect"]) {
  try {
    for (const item of operation.parameters) validator(item.schema, dialect, false);
    for (const body of Object.values(operation.content)) validator(body, dialect, false);
    for (const response of Object.values(operation.responses)) {
      for (const item of response.headers) validator(item.schema, dialect, true);
      for (const body of Object.values(response.content)) validator(body, dialect, true);
    }
  } catch { throw new Error("Invalid schema or unsupported constraint at " + operation.key + "."); }
}

function selectMedia(content: Media, value: string) {
  const type = mediaType(value);
  return content[type] ?? content[type.split("/")[0] + "/*"] ?? content["*/*"];
}

function plain(value: JsonValue, schema: Schema) {
  if (typeof value !== "string") return value;
  const type = objectOf(schema).type;
  if (type === "boolean" && /^(true|false)$/.test(value)) return value === "true";
  if ((type === "integer" || type === "number") && /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)) return Number(value);
  return value;
}

function safeEvidence(value: unknown, depth = 0, budget = { count: 0 }): boolean {
  if (++budget.count > 5000 || depth > 24 || Array.isArray(value) && value.length > 500) return false;
  if (typeof value === "string") return value.length <= 32768 && !/\[redacted\]|\[masked\]|\[secret\]|\[omitted\]|\*\*\*|\{\{[^}]+\}\}/i.test(value);
  if (value && typeof value === "object") return Object.values(value).every((item) => safeEvidence(item, depth + 1, budget));
  return true;
}

export function validateOperation(dialect: Snapshot["dialect"], operation: Operation, request?: HttpRequest, response?: HttpResponse,
  executionError = false): Validation {
  const issues: Issue[] = [];
  const add = (status: Issue["status"], path: string, rule: string, message: string) => {
    if (issues.length < 30) issues.push({ status, path: path.slice(0, 480), rule, message });
  };
  const fail = (path: string, rule: string, message: string) => add("Violation", path, rule, message);
  const unknown = (path: string, message: string) => add("Insufficient evidence", path, "capture", message);
  for (const message of operation.unsupported) add("Unsupported", "operation", "schema", message);
  function check(value: JsonValue, schema: Schema, path: string, isResponse: boolean) {
    if (value === undefined || !safeEvidence(value)) return unknown(path, "Value was redacted, unresolved or exceeds the validation limit.");
    const validate = validator(schema, dialect, isResponse);
    if (!validate(value)) {
      const error = validate.errors?.[0];
      const field = error?.keyword === "required" ? "/" + String(error.params.missingProperty) : "";
      fail(path + (error?.instancePath ?? "") + field, error?.keyword ?? "schema", error?.keyword === "required" ? "Required field is missing." : "Value violates the " + (error?.keyword ?? "schema") + " constraint.");
    }
  }
  function parameter(param: Parameter, values: string[], isResponse: boolean) {
    const path = (isResponse ? "response." : "request.") + param.location + "." + param.name;
    if (!values.length) {
      if (param.required) fail(path, "required", "Required parameter is missing.");
      return;
    }
    const schema = objectOf(param.schema);
    if (schema.type === "object") return add("Unsupported", path, "serialization", "Object parameters require manual validation.");
    if (schema.type === "array") {
      const parts = param.location === "query" && param.explode !== false ? values : values.flatMap((v) => v.split(","));
      check(parts.map((v) => plain(v, schema.items as Schema)), param.schema, path, isResponse);
    } else if (values.length > 1) add("Unsupported", path, "serialization", "Repeated scalar parameter.");
    else check(plain(values[0], param.schema), param.schema, path, isResponse);
  }
  function body(content: Media, required: boolean, value: JsonValue | undefined, type: string | undefined, isResponse: boolean) {
    const path = isResponse ? "response.body" : "request.body";
    if (value === undefined) {
      if (required) fail(path, "required", "A body is required.");
      return;
    }
    if (!Object.keys(content).length) return fail(path, "content", "The contract does not describe a body.");
    if (!type) return unknown(path, "Content-Type was not captured.");
    const schema = selectMedia(content, type);
    if (schema === undefined) return fail(path, "content-type", "Content-Type is not documented.");
    const media = mediaType(type);
    if (!media.endsWith("/json") && !media.endsWith("+json") && !media.startsWith("text/")) {
      return add("Unsupported", path, "media", "Only JSON and text body validation is supported.");
    }
    check(value, schema, path, isResponse);
  }
  try {
    if (!request) unknown("request", "The request was not retained.");
    else {
      if (typeof request.method !== "string" || typeof request.url !== "string") {
        unknown("request.route", "The method or route was not retained.");
      } else {
        const values = templateMatch(operation, request.method, request.url);
        if (!values) fail("request.route", "route", "Method or route does not match the operation.");
        const url = new URL(request.url, "https://contract.invalid");
        const headers = new Headers(request.headers);
        const sent = response?.executed;
        if (sent?.headers) for (const [name, value] of sent.headers) if (!headers.has(name)) headers.set(name, value);
        for (const param of operation.parameters) {
          const header = headers.get(param.name);
          const path = values?.[param.name];
          parameter(param, param.location === "path" ? path === undefined ? [] : [path]
            : param.location === "query" ? url.searchParams.getAll(param.name)
            : param.location === "cookie" ? (request.cookies ?? []).filter((item) => item.key === param.name).map((item) => item.value)
            : header === null ? [] : [header], false);
        }
        if (operation.security.length && !operation.security.some((group) => group.every((auth) => {
          if (auth.type === "apikey") return auth.location === "query" ? !!url.searchParams.get(auth.name)
            : auth.location === "cookie" ? request.cookies?.some((item) => item.key === auth.name && !!item.value) : !!headers.get(auth.name);
          if (request.auth && (request.auth.type === auth.type || request.auth.type === "bearer" && ["oauth2", "openidconnect"].includes(auth.type))) return true;
          const value = headers.get("authorization");
          return !!value && (auth.type === "basic" ? /^Basic \S/i.test(value) : /^Bearer \S/i.test(value));
        }))) unknown("request.authentication", "Required credential presence could not be confirmed from the capture.");
        if (request.payload) add("Unsupported", "request.body", "payload", "Encoded payload cannot be validated from the preview.");
        else body(operation.content, operation.required, request.body, headers.get("content-type") ?? undefined, false);
      }
    }
    if (executionError) add("Execution error", "execution", "transport", "The execution ended without a complete response.");
    else if (!response || !Number.isInteger(response.statusCode)) unknown("response", "No response status was captured.");
    else {
      const status = String(response.statusCode);
      const rule = operation.responses[status] ?? operation.responses[status[0] + "XX"] ?? operation.responses.default;
      if (!rule) fail("response.status", "status", "HTTP " + status + " is undocumented.");
      else {
        const headers = new Headers(response.headers);
        if (!Array.isArray(response.headers)) unknown("response.headers", "Response headers were not retained.");
        for (const param of rule.headers) {
          const value = headers.get(param.name);
          parameter(param, value === null ? [] : [value], true);
        }
        if (response.capture && (!response.capture.complete || response.capture.withheld || response.capture.binary)) unknown("response.body", "The captured body is incomplete or withheld.");
        else {
          const type = headers.get("content-type") ?? response.capture?.mediaType;
          const empty = response.capture?.bytes === 0 || response.body === "" && (!type || !Object.keys(rule.content).length && !response.capture) ||
            response.body === null && (!type || status === "204" || status === "304" || operation.method === "HEAD");
          if (response.body === undefined && !empty) unknown("response.body", "The body was not retained.");
          else if (response.bodyFormat === "text" && type && /(?:\/|\+)json\b/i.test(type)) fail("response.body", "format", "The declared JSON body could not be parsed.");
          else body(rule.content, Object.keys(rule.content).length > 0 && operation.method !== "HEAD", empty ? undefined : response.body, type, true);
        }
      }
    }
  } catch { add("Unsupported", "operation", "validation", "The captured format or schema could not be evaluated."); }
  const status = (["Execution error", "Violation", "Unsupported", "Insufficient evidence"] as const).find((state) => issues.some((issue) => issue.status === state)) ?? "Passed";
  return { operation: operation.key, status, issues };
}
