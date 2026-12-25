/** Purpose: Validates Postman exports and maps supported fields into saved Workbench drafts. */

import { isVariableName } from "@/engine/chaining/variableExtractor";
import { encodeQueryValue } from "@/engine/chaining/variableResolver";
import { HTTP_METHODS } from "@/features/playground/playground-config";
import { cookiePairs } from "@/features/playground/credential-text";
import { MAX_ENVIRONMENT_VARIABLES, MAX_VARIABLE_LENGTH, validateEnvironmentVariables, type VariableInput } from "@/features/workspace/environment-data";
import { nameOf, object, savedDraft, sensitiveName, WorkspaceInputError, type RequestRow, type SavedDraft } from "@/features/workspace/workspace-data";
import { parseRequestTemplate, safeCredentialReference } from "@/features/workspace/request-template";
import { pathParameters } from "@/features/workspace/path-template";
import type { AdvancedDraft } from "@/features/workspace/advanced-draft";

export const MAX_POSTMAN_BYTES = 256 * 1024;
export const MAX_POSTMAN_ITEMS = 200;
const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

type RecordValue = Record<string, unknown>;
type Variable = { id: string; name: string; value?: VariableInput; unset?: boolean; warnings: string[] };
type NodeBase = { id: string; name: string; warnings: string[] };
export type PostmanNode = (NodeBase & { kind: "folder"; children: PostmanNode[] })
  | (NodeBase & { kind: "request"; draft?: SavedDraft; references: string[] });
type Collection = { kind: "collection"; version: "2.0" | "2.1"; name: string; warnings: string[]; nodes: PostmanNode[]; variables: Variable[] };
type Environment = { kind: "environment"; name: string; warnings: string[]; variables: Variable[] };
export type PostmanDocument = Collection | Environment;

function reject(message: string): never { throw new WorkspaceInputError(message); }

function members(value: unknown, limit: number, label: string) {
  if (!Array.isArray(value) || value.length > limit) reject(label + " must contain at most " + limit + " entries.");
  return value as unknown[];
}

function string(value: unknown, limit: number, label: string) {
  if (typeof value !== "string" || value.length > limit || value.includes("\0") || !value.isWellFormed()) {
    reject(label + " must be valid text within " + limit + " characters.");
  }
  return value;
}

function decoded(source: string) {
  if (new TextEncoder().encode(source).length > MAX_POSTMAN_BYTES) reject("Postman exports are limited to 256 KiB. Split this export and try again.");
  let value: unknown;
  try { value = JSON.parse(source.replace(/^\uFEFF/, "")); }
  catch { reject("This file is not valid JSON. Export a Collection v2.0/v2.1 or a Postman Environment."); }
  let count = 0;
  function inspect(node: unknown, depth: number) {
    if (++count > 25_000 || depth > 32) reject("This export is too deeply nested or contains too many fields.");
    if (typeof node === "number" && !Number.isFinite(node)) reject("Postman exports must use finite numbers.");
    if (!node || typeof node !== "object") return;
    for (const [key, child] of Object.entries(node)) {
      if (UNSAFE_KEYS.has(key)) reject("The export contains an unsafe object key.");
      inspect(child, depth + 1);
    }
  }
  inspect(value, 0);
  return object(value);
}

function warningsOf(value: RecordValue) {
  const warnings: string[] = [];
  if (Array.isArray(value.event) && value.event.length) warnings.push("Scripts and event handlers are omitted.");
  if (Array.isArray(value.response) && value.response.length) warnings.push("Saved response examples are omitted.");
  if (value.description) warnings.push("Studio folders and saved requests do not store Postman descriptions.");
  if (value.protocolProfileBehavior) warnings.push("Postman runtime options are omitted. Studio applies its own execution policy.");
  if (value.cookie || value.cookies) warnings.push("Postman cookie jars are omitted. Review explicit Cookie headers.");
  return warnings;
}

function rows(input: unknown, label: string, form = false): RequestRow[] {
  if (input === undefined || input === null) return [];
  return members(input, 100, label).map((entry) => {
    const row = object(entry);
    if (row.disabled !== undefined && typeof row.disabled !== "boolean") reject(label + " has an invalid enabled state.");
    if (form && row.type !== undefined && row.type !== "text") reject(label + " contains an unsupported field type.");
    return { key: string(row.key, 256, label + " name"), value: row.value == null ? "" : string(row.value, 8192, label + " value"),
      ...(row.disabled === true && { enabled: false }) };
  });
}

function headersOf(value: unknown): RequestRow[] {
  if (typeof value !== "string") return rows(value, "Headers");
  return members(value.split(/\r?\n/).filter(Boolean), 100, "Headers").map((line) => {
    const text = string(line, 8449, "Header");
    const colon = text.indexOf(":");
    if (colon <= 0 || /^[ \t]/.test(text)) reject("Text headers must use one Name: value per line.");
    return { key: text.slice(0, colon).trim(), value: text.slice(colon + 1).trim() };
  });
}

function variablesOf(value: unknown): Variable[] {
  if (value === undefined) return [];
  const entries = members(value, MAX_ENVIRONMENT_VARIABLES, "Variables");
  const names = entries.map((entry) => {
    const row = object(entry);
    return row.key ?? row.id;
  });
  return entries.map((entry, index) => {
    const row = object(entry);
    const id = String(index);
    const name = names[index];
    if (typeof name !== "string" || !isVariableName(name)) return { id, name: "Variable " + (index + 1), warnings: ["Use a Studio variable name: letters, digits and underscores, starting with a letter or underscore."] };
    if (names.indexOf(name) !== names.lastIndexOf(name)) return { id, name, warnings: ["Duplicate Postman variable name. Resolve the ambiguity in the source and preview again."] };
    try {
      if (row.enabled !== undefined && typeof row.enabled !== "boolean" || row.disabled !== undefined && typeof row.disabled !== "boolean") {
        reject("Variable enabled state is invalid.");
      }
      const raw = row.value;
      if (raw != null && typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") reject("Variable values must be scalar.");
      const text = raw == null ? undefined : string(String(raw), MAX_VARIABLE_LENGTH, "Variable value");
      const secret = row.type === "secret" || row.type === "sensitive" || row.secret === true || sensitiveName.test(name) ||
        Boolean(text && /^(?:Bearer\s|Basic\s|-----BEGIN .*PRIVATE KEY-----|eyJ[\w-]+\.[\w-]+\.[\w-]+$|sk[-_]live[-_]|gh[pousr]_|xox[baprs]-)/i.test(text));
      const enabled = row.enabled !== false && row.disabled !== true && (secret || text !== undefined);
      const [value] = validateEnvironmentVariables([{ name, type: secret ? "secret" : "text", enabled,
        value: secret ? text || undefined : text ?? "" }]);
      return { id, name, value, unset: text === undefined, warnings: text === undefined && !secret ? ["Unset text is stored as disabled with an empty value."] : [] };
    } catch (error) {
      if (!(error instanceof WorkspaceInputError)) throw error;
      return { id, name, warnings: [error.message] };
    }
  });
}

function authOf(value: unknown, warnings: string[]): RecordValue {
  if (value == null) return { type: "none" };
  const auth = object(value);
  const type = auth.type;
  if (type === "noauth") return { type: "none" };
  if (type !== "bearer" && type !== "basic" && type !== "apikey") {
    warnings.push("Unsupported Postman authentication is omitted. Configure authentication before sending.");
    return { type: "none" };
  }
  const fields = auth[type];
  const attributes = Array.isArray(fields) ? new Map(members(fields, 20, "Authentication").map((entry) => {
    const field = object(entry);
    return [field.key, field.value];
  })) : new Map(Object.entries(object(fields ?? {})));
  const read = (key: string) => string(attributes.get(key) ?? "", 8192, "Authentication field");
  if (type === "bearer") return { type, value: read("token") };
  if (type === "basic") return { type, username: read("username"), value: read("password") };
  const location = read("in");
  const name = read("key");
  if ((location !== "header" && location !== "query") || !name) reject("Supply the API key name and choose header or query in Postman.");
  return { type: "api-key", name, location, value: read("value") };
}

function inheritedAuth(value: unknown, parent: unknown) {
  if (value == null || typeof value === "object" && "type" in value && value.type === "inherit") return parent;
  return value;
}

function bodyOf(input: unknown, headers: RequestRow[], method: string, warnings: string[]) {
  const advanced: AdvancedDraft = { mode: "none" };
  let bodyText = "";
  if (input == null) return { advanced, bodyText };
  const body = object(input);
  if (body.disabled === true || body.mode === undefined) return { advanced, bodyText };
  if (method === "GET" || method === "HEAD") warnings.push("Studio keeps this body as a draft but does not send bodies with GET or HEAD.");
  switch (body.mode) {
    case "raw": {
      const raw = string(body.raw ?? "", 64 * 1024, "Raw body");
      const contentType = headers.find((row) => row.enabled !== false && row.key.trim().toLowerCase() === "content-type")?.value.toLowerCase().split(";")[0].trim();
      const options = body.options === undefined ? {} : object(body.options);
      const language = options.raw === undefined ? undefined : object(options.raw).language;
      const mediaMode = contentType?.match(/(?:\/|\+)(json|xml|html)$/)?.[1];
      const languageMode = language === "json" || language === "xml" || language === "html" ? language : undefined;
      if (mediaMode && languageMode && mediaMode !== languageMode) warnings.push("Raw body language and Content-Type differ. The Content-Type determines the body editor.");
      const mode = mediaMode ?? languageMode;
      if (mode === "json") {
        advanced.mode = mode;
        bodyText = raw;
        if (raw.trim()) {
          try { JSON.parse(raw); }
          catch { warnings.push("JSON is incomplete or malformed. Review the retained draft before sending."); }
        }
      } else {
        advanced.mode = mode === "xml" || mode === "html" ? mode : "text";
        advanced.text = { [advanced.mode]: raw };
      }
      break;
    }
    case "urlencoded": advanced.mode = "form"; advanced.form = rows(body.urlencoded, "Form fields", true); break;
    case "formdata":
      advanced.mode = "multipart";
      advanced.multipart = members(body.formdata ?? [], 100, "Multipart fields").map((item) => {
        const part = object(item);
        if (part.contentType) reject("This multipart field specifies a custom Content-Type that Studio cannot preserve.");
        if (part.type !== "file") return rows([part], "Multipart fields", true)[0];
        if (Array.isArray(part.src) && part.src.length > 1) reject("A multipart field references multiple files. Split it into separate fields.");
        const slot = rows([{ key: part.key, disabled: part.disabled }], "Multipart fields")[0];
        return { key: slot.key, enabled: slot.enabled };
      });
      if (advanced.multipart.some((part) => !("value" in part))) warnings.push("File slots require local reselection.");
      break;
    case "file": advanced.mode = "binary"; advanced.binary = {}; warnings.push("The binary file requires local reselection."); break;
    case "graphql": reject("GraphQL-specific bodies need manual conversion to an HTTP JSON request.");
    default: reject("This request body mode is unsupported.");
  }
  return { advanced, bodyText };
}

function urlOf(input: unknown, warnings: string[]) {
  const address = typeof input === "string" ? { raw: input } : object(input);
  const join = (value: unknown, separator: string) => Array.isArray(value)
    ? members(value, 100, "URL components").map((piece) => string(piece, 4096, "URL component")).join(separator)
    : string(value ?? "", 4096, "URL component");
  const host = join(address.host, ".");
  const protocol = string(address.protocol ?? "", 32, "URL scheme");
  if (protocol && !/^https?$/i.test(protocol)) reject("Only HTTP and HTTPS request URLs are supported.");
  const port = address.port == null ? "" : ":" + string(address.port, 64, "URL port");
  const pathname = join(address.path, "/").replace(/^\//, "");
  const hash = address.hash == null ? "" : "#" + string(address.hash, 4096, "URL fragment");
  let url = string(address.raw ?? ((protocol ? protocol + "://" : "") + host + port + (pathname ? "/" + pathname : "") + hash), 4096, "URL").trim();
  let queries = rows(address.query, "Query parameters");
  if (address.query != null && url.split("#", 1)[0].includes("?")) {
    const [beforeFragment] = url.split("#", 1);
    const queryStart = beforeFragment.indexOf("?");
    const raw = [...new URLSearchParams(beforeFragment.slice(queryStart + 1))];
    const enabled = queries.filter((entry) => entry.enabled !== false);
    if (raw.length !== enabled.length || raw.some(([key, value], index) => key !== enabled[index].key || value !== enabled[index].value)) {
      reject("The raw URL query and structured query disagree. Reconcile the query in Postman.");
    }
    const base = beforeFragment.slice(0, queryStart);
    let rebuilt: string | undefined;
    try {
      if (enabled.every(({ key }) => key.trim() && !key.includes("{{"))) {
        rebuilt = enabled.map(({ key, value }) => encodeURIComponent(key.trim()) + "=" + encodeQueryValue(value)).join("&");
      }
    }
    catch { /* Preserve a raw representation when parameter rows cannot reproduce it. */ }
    if (rebuilt === beforeFragment.slice(queryStart + 1)) url = base + url.slice(beforeFragment.length);
    else {
      queries = queries.filter((entry) => entry.enabled === false);
      if (enabled.length) warnings.push("Enabled query parameters stay in the URL to preserve their exact encoding and order.");
    }
  }
  const path = rows(address.variable, "Path variables").map((row) => {
    if (row.enabled === false || !isVariableName(row.key)) reject("A path variable is disabled or has an unsupported name.");
    return { key: row.key, value: row.value };
  });
  if (new Set(path.map(({ key }) => key)).size !== path.length) reject("A path variable is listed more than once.");
  if (path.some(({ key }) => !pathParameters(url).includes(key))) reject("A Postman path variable has no matching :name or {name} in the URL.");
  if (url.includes("#")) {
    url = url.split("#", 1)[0];
    warnings.push("The URL fragment is omitted. Fragments are not sent over HTTP.");
  }
  const scheme = /^[a-z][\w+.-]*:\/\//i.exec(url)?.[0];
  if (scheme && !/^https?:\/\//i.test(scheme)) reject("Only HTTP and HTTPS request URLs are supported.");
  if (!scheme && !url.startsWith("{{")) reject("Supply an HTTP or HTTPS URL or a base URL variable.");
  const dynamic = /\{\{\s*\$/.test(url);
  if (!dynamic) {
    try { parseRequestTemplate(url); }
    catch { reject("The request URL is malformed or contains login credentials or an unsupported variable name."); }
  }
  return { url, queries, path };
}

function requestNode(item: RecordValue, id: string, name: string, inherited: unknown, warnings: string[], aliases: readonly string[]): PostmanNode {
  const request = typeof item.request === "string" ? { url: item.request, method: "GET" } : object(item.request);
  warnings.push(...warningsOf(request));
  const method = HTTP_METHODS.find((value) => value === request.method);
  if (!method) reject("Studio does not support this HTTP method.");
  const headers = headersOf(request.header);
  if (headers.some(({ key, value, enabled }) => enabled !== false && (!/^[!#$%&'*+.^_|~\w-]+$/.test(key.trim()) || /[\r\n]/.test(value)))) {
    reject("An enabled header has an invalid name or line break.");
  }
  const auth = authOf(inheritedAuth(request.auth, inherited), warnings);
  const enabledHeaderNames = headers.filter(({ enabled }) => enabled !== false).map(({ key }) => key.trim().toLowerCase());
  if (new Set(enabledHeaderNames).size !== enabledHeaderNames.length) warnings.push("Repeated headers are retained as draft rows. The HTTP client may combine them when sending.");
  if (auth.type === "api-key" && auth.location === "header" && typeof auth.name === "string" && enabledHeaderNames.includes(auth.name.toLowerCase())) {
    warnings.push("An explicit header conflicts with the API key setting. Review it before sending.");
  }
  if (auth.type !== "none" && headers.some(({ key, enabled }) => key.trim().toLowerCase() === "authorization" && enabled !== false)) {
    warnings.push("An explicit Authorization header conflicts with Auth. Review it before sending.");
  }
  const cookieHeaders = headers.filter(({ key, enabled }) => enabled !== false && key.trim().toLowerCase() === "cookie");
  const cookie = cookieHeaders.length === 1 ? cookieHeaders[0] : undefined;
  const cookies = cookie ? cookiePairs(cookie.value) : [];
  const useCookieRows = Boolean(cookie && cookies.length && !request.cookie && !request.cookies &&
    cookies.every(({ key, value }) => /^[!#$%&'*+.^_|~\w-]+$/.test(key) && (safeCredentialReference.test(value) || !/[\s,;"]/.test(value))) &&
    cookies.map(({ key, value }) => key + "=" + value).join("; ") === cookie.value);
  if (cookieHeaders.length && !useCookieRows) warnings.push("Cookie headers could not be safely converted into cookie rows. Review the retained header draft.");
  const { url, queries, path } = urlOf(request.url, warnings);
  if (auth.type === "api-key" && auth.location === "query" && typeof auth.name === "string" &&
    (queries.some(({ key, enabled }) => key === auth.name && enabled !== false) ||
      new URLSearchParams(url.split("?")[1] ?? "").has(auth.name))) {
    warnings.push("An explicit query parameter conflicts with the API key setting. Review it before sending.");
  }
  const { bodyText, advanced } = bodyOf(request.body, headers, method, warnings);
  if (path.length) advanced.path = path;
  if (useCookieRows) advanced.cookies = cookies;
  // Import goes through the ordinary saved-draft credential scrubber. Recognized
  // collection secrets are also checked for inline copies across request fields.
  const candidate = { method, url, config: { auth, headers: useCookieRows ? headers.filter((header) => header !== cookie) : headers, queries, bodyText, advanced } };
  const draft = savedDraft(candidate);
  if (containsAlias(JSON.stringify(draft), aliases)) reject("This request contains a literal copy of a known credential. Replace it with a variable reference.");
  if (draft.config.needsSecrets) warnings.push("Literal credentials were cleared or authentication needs a value. Configure authorized secret references before sending.");
  const references = [...new Set([...JSON.stringify(draft).matchAll(/\{\{([^{}]+)\}\}/g)].map((match) => match[1]))];
  if (references.some((key) => !isVariableName(key))) warnings.push("Dynamic and unsupported variable syntax stays unresolved. Studio does not execute it.");
  if (references.some(isVariableName)) warnings.push("Variable references remain unresolved until the matching Studio environment is selected.");
  return { id, name, kind: "request", draft, warnings, references: references.filter(isVariableName) };
}

export function parsePostman(source: string): PostmanDocument {
  const root = decoded(source);
  const collection = "info" in root || "item" in root;
  const environment = root._postman_variable_scope === "environment";
  if (collection && (environment || "values" in root)) reject("This export mixes Collection and Environment fields.");
  if (environment) {
    const variables = variablesOf(root.values ?? reject("The Environment export is missing its values array."));
    const aliases = secretAliases(variables);
    const name = checkedName(root.name, aliases);
    return { kind: "environment", name, warnings: [], variables: protectVariableAliases(variables, aliases) };
  }
  if (!collection) reject("Choose an exported Postman Collection or Environment. Global variables and other exports are unsupported.");
  const info = object(root.info);
  const version = typeof info.schema === "string" && /^https?:\/\/schema\.(?:getpostman|postman)\.com\/(?:json\/collection|collection\/json)\/v(2\.[01])\.0\/(?:draft-0[47]\/)?collection\.json$/.exec(info.schema)?.[1];
  if (version !== "2.0" && version !== "2.1") reject("Export the Collection as Postman v2.0 or v2.1 JSON.");
  const variables = variablesOf(root.variable);
  const aliases = [...new Set([...secretAliases(variables), ...requestAliases(root)])];
  const name = checkedName(info.name, aliases);
  const warnings = [...warningsOf(root), ...warningsOf(info)];
  if (variables.length) warnings.push("Collection variables can be imported separately. Studio does not merge Postman variable scopes or choose precedence.");
  let folders = 0;
  let requests = 0;
  function walk(input: unknown, parent: string, depth: number, inherited: unknown): PostmanNode[] {
    if (depth > 12) reject("Use at most 12 nested folder levels.");
    return members(input, MAX_POSTMAN_ITEMS, "Collection items").map((entry, index) => {
      const item = object(entry);
      const id = parent + index;
      const notes = warningsOf(item);
      const folder = "item" in item;
      if (folder && "request" in item) reject("A collection item cannot be both a folder and a request.");
      if (item.variable !== undefined) notes.push("Folder and item variables are omitted. Map these references explicitly in a Studio environment.");
      if (folder) {
        if (++folders > 100) reject("Import at most 100 folders per export.");
        return { id, kind: "folder", name: checkedName(item.name, aliases), warnings: notes, children: walk(item.item, id + ".", depth + 1, inheritedAuth(item.auth, inherited)) };
      }
      if (++requests > 100) reject("Import at most 100 requests per export.");
      let itemName = "Request " + requests;
      try {
        itemName = checkedName(item.name, aliases);
        return requestNode(item, id, itemName, inheritedAuth(item.auth, inherited), notes, aliases);
      } catch (error) {
        if (!(error instanceof WorkspaceInputError)) throw error;
        return { id, kind: "request", name: itemName, warnings: [...notes, error.message], references: [] };
      }
    });
  }
  const nodes = walk(root.item, "", 1, root.auth);
  return { kind: "collection", version, name, warnings, nodes, variables: protectVariableAliases(variables, aliases) };
}

function secretAliases(variables: readonly Variable[]) {
  return variables.flatMap(({ value }) => value?.type === "secret" && value.value && value.value.length >= 8 ? [value.value] : []);
}

function containsAlias(text: string, aliases: readonly string[]) {
  return aliases.some((value) => text.includes(value) || text.includes(encodeURIComponent(value)) || text.includes(JSON.stringify(value).slice(1, -1)));
}

function checkedName(value: unknown, aliases: readonly string[]) {
  const name = nameOf(value);
  if (containsAlias(name, aliases)) reject("Remove a literal credential from an import name before continuing.");
  return name;
}

function protectVariableAliases(variables: Variable[], aliases: readonly string[]) {
  return variables.map((entry, index) => {
    if (containsAlias(entry.name, aliases)) return { id: entry.id, name: "Variable " + (index + 1), warnings: ["Remove the literal credential from the variable name."] };
    const value = entry.value;
    if (value?.type !== "text" || !value.value || !containsAlias(value.value, aliases)) return entry;
    return { ...entry, value: { ...value, type: "secret" as const }, warnings: [...entry.warnings, "Known credential in a value. Studio treats this variable as secret."] };
  });
}

function requestAliases(root: RecordValue) {
  const aliases = new Set<string>();
  const remember = (value: unknown) => {
    if (typeof value !== "string" || value.length < 8 || !value.isWellFormed() || safeCredentialReference.test(value)) return;
    aliases.add(value);
    const credential = /^(?:Basic|Bearer)\s+(\S+)/i.exec(value)?.[1];
    if (credential && credential.length >= 8) aliases.add(credential);
  };
  function scan(value: unknown, auth = false) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const child of value) scan(child, auth);
      return;
    }
    const row = value as RecordValue;
    if (typeof row.key === "string") {
      if (sensitiveName.test(row.key) || auth && /^(?:value|username|secret|consumerKey)$/i.test(row.key)) remember(row.value);
      if (/^cookie$/i.test(row.key) && typeof row.value === "string") for (const cookie of cookiePairs(row.value)) remember(cookie.value);
    }
    for (const [key, child] of Object.entries(row)) {
      if (sensitiveName.test(key) || auth && /^(?:value|username|consumerKey)$/i.test(key)) remember(child);
      if (key !== "event" && key !== "response" && key !== "src") scan(child, auth || key === "auth");
    }
  }
  scan(root);
  return aliases;
}

export function flattenPostman(nodes: readonly PostmanNode[]): PostmanNode[] {
  return nodes.flatMap((node) => node.kind === "folder" ? [node, ...flattenPostman(node.children)] : [node]);
}

export function postmanLeaves(nodes: readonly PostmanNode[]): string[] {
  return nodes.flatMap((node) => node.kind === "folder" ? node.children.length ? postmanLeaves(node.children) : [node.id] : node.draft ? [node.id] : []);
}

/** The browser gets metadata only, never a mapped draft or a variable value. */
export function postmanPreview(document: PostmanDocument) {
  function mapNodes(nodes: PostmanNode[]): PostmanPreviewNode[] {
    return nodes.map((node) => {
      if (node.kind === "folder") return { ...node, children: mapNodes(node.children) };
      const { draft, ...metadata } = node;
      return { ...metadata, blocked: !draft, method: draft?.method, body: draft?.config.advanced?.mode, auth: draft?.config.auth.type,
        target: draft?.url.split(/[?#]/, 1)[0], references: node.references };
    });
  }
  const { kind, name, warnings, variables } = document;
  return { kind, name, warnings, version: kind === "collection" ? document.version : undefined,
    nodes: kind === "collection" ? mapNodes(document.nodes) : [],
    variables: variables.map(({ id, name, value, unset, warnings }) => ({
      id, name, type: value?.type, enabled: value?.enabled, configured: Boolean(value?.value), unset, blocked: !value, warnings,
    })) };
}

export type PostmanPreviewNode = (NodeBase & { kind: "folder"; children: PostmanPreviewNode[] })
  | (NodeBase & { kind: "request"; blocked: boolean; method?: string; body?: string; auth?: string; target?: string; references: string[] });
export type PostmanPreview = ReturnType<typeof postmanPreview>;
