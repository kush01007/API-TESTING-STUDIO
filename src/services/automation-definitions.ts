/** Purpose: Validates automation definitions and permits only reusable credential references in saved requests. */

import type { FormField, HttpRequest, RequestAuth, WirePayload } from "@/engine/types/request.types";
import type { TestCase } from "@/engine/types/test.types";
import { isVariableName } from "@/engine/chaining/variableExtractor";
import { validVariableTemplate } from "@/engine/chaining/variableResolver";
import { validateWorkflow } from "@/features/playground/playground-workflow-server";
import { checkPlaygroundAssertions } from "@/features/playground/playground-assertion-server";
import { requestAuthTemplate } from "@/features/playground/playground-server";
import { SANDBOX_ORIGIN } from "@/features/playground/playground-config";
import { object, nameOf, savedDraft, sensitiveName, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { safeCredentialReference } from "@/features/workspace/request-template";
import { checkedCookies, checkedPayload } from "@/engine/executor/requestPayload";
import { mapCredentialText } from "@/features/playground/credential-text";

function credential(value: unknown): string {
  if (typeof value !== "string" || !safeCredentialReference.test(value)) {
    throw new WorkspaceInputError("Replace literal credentials with environment or workflow variable references before saving.");
  }
  return value;
}

export function reusableAuth(value: unknown): RequestAuth | undefined {
  const auth = requestAuthTemplate(value);
  if (auth === false) throw new WorkspaceInputError("Use a supported authentication configuration.");
  if (auth?.type === "bearer") credential(auth.token);
  if (auth?.type === "basic") { credential(auth.username); credential(auth.password); }
  if (auth?.type === "api-key") credential(auth.value);
  return auth;
}

export function reusableRequest(value: unknown): HttpRequest {
  const request = object(value);
  const auth = reusableAuth(request.auth);
  if (typeof request.url !== "string" || !request.url.trim() || !validVariableTemplate(request.url)) throw new WorkspaceInputError("Provide a valid request URL template.");
  const structuralUrl = request.url.replace(/^\{\{[^}]+\}\}/, SANDBOX_ORIGIN).replace(/\{\{[^}]+\}\}/g, "variable");
  try {
    const url = new URL(structuralUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error();
  } catch { throw new WorkspaceInputError("Use an HTTP or HTTPS URL template without embedded credentials."); }
  const headers = Object.entries(request.headers === undefined ? {} : object(request.headers));
  let payload: WirePayload | undefined = undefined;
  let cookies: FormField[] | undefined = undefined;
  try {
    payload = checkedPayload(request.payload, false);
    cookies = checkedCookies(request.cookies, false);
  } catch (error) { throw new WorkspaceInputError(error instanceof Error ? error.message : "Invalid payload."); }
  for (const cookie of cookies ?? []) if (cookie.value) credential(cookie.value);
  const sensitive = (name: string) => sensitiveName.test(name) || (auth?.type === "api-key" && name.toLowerCase() === auth.name.toLowerCase());
  if (payload && "text" in payload) mapCredentialText(payload.text, sensitive, (value) => value ? credential(value) : value);
  if (payload?.kind === "form" || payload?.kind === "multipart") {
    for (const item of payload.kind === "form" ? payload.fields : payload.parts) if ("value" in item && item.value) {
      if (sensitive(item.key)) credential(item.value);
      mapCredentialText(item.value, sensitive, (value) => value ? credential(value) : value);
    }
  }
  const checked = savedDraft({ ...request, config: { headers: headers.map(([key, value]) => ({ key, value })),
    queries: [], body: request.body, auth: auth ?? { type: "none" }, maxRedirects: request.maxRedirects } });
  if (checked.config.needsSecrets) credential(undefined);
  return {
    method: checked.method, url: checked.url, timeoutMs: checked.timeoutMs, auth,
    headers: Object.fromEntries(checked.config.headers.map(({ key, value }) => [key, value])),
    body: checked.config.body,
    ...(checked.config.maxRedirects && { maxRedirects: checked.config.maxRedirects }),
    ...(payload && { payload }), ...(cookies?.length && { cookies }),
  };
}

export function reusableAssertions(value: unknown, request: HttpRequest, allowEmpty = false) {
  const checked = checkPlaygroundAssertions(value, { ...request, url: SANDBOX_ORIGIN }, allowEmpty);
  if (!checked.ok) throw new WorkspaceInputError(checked.message);
  function check(value: unknown) {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (sensitiveName.test(key) && child !== null && child !== "") throw new WorkspaceInputError("Remove credentials from assertion values and schema examples.");
      check(child);
    }
  }
  return checked.value.map((rule) => {
    switch (rule.type) {
      case "status": return { type: rule.type, expected: rule.expected };
      case "response-time": return { type: rule.type, maxMs: rule.maxMs };
      case "type": return { type: rule.type, path: rule.path, expected: rule.expected };
      case "required-field": return { type: rule.type, path: rule.path };
      case "body":
        if (rule.path?.some((part) => typeof part === "string" && sensitiveName.test(part))) {
          throw new WorkspaceInputError("Use a type or required-field assertion for a sensitive field.");
        }
        check(rule.expected);
        return { type: rule.type, path: rule.path, expected: rule.expected };
      case "schema":
        // Schema keywords can describe sensitive properties. Only compare their shape, not literal credentials.
        if (typeof rule.schema === "object") {
          const schema = JSON.stringify(rule.schema);
          if (/"(?:const|enum|default|examples)"\s*:/.test(schema)) check(rule.schema);
        }
        return { type: rule.type, schema: rule.schema };
    }
  });
}

export function manualCases(value: unknown): TestCase[] {
  if (!Array.isArray(value) || value.length > 25) throw new WorkspaceInputError("Use at most 25 manual cases.");
  return value.map((item, index) => {
    const row = object(item);
    const request = reusableRequest(row.request);
    return { id: `manual-${index + 1}`, name: nameOf(row.name), request,
      ...(row.origin === "ai" && { origin: "ai" as const }), assertions: reusableAssertions(row.assertions, request) };
  });
}

export function reusableWorkflow(value: unknown) {
  const checked = validateWorkflow(value);
  if (!checked.ok) throw new WorkspaceInputError(checked.message);
  const names = new Set<string>();
  return { ...checked.value, steps: checked.value.steps.map((step, index) => {
    const request = reusableRequest(step.request);
    for (const rule of step.extract ?? []) {
      if (!isVariableName(rule.name) || names.has(rule.name) || !/^(?:body(?:\.[\w-]+)*|headers\.[!#$%&'*+.^_\x60|~\w-]+)$/.test(rule.path)) {
        throw new WorkspaceInputError("Use unique extraction names and valid body or header paths.");
      }
      names.add(rule.name);
    }
    return { ...step, id: `step-${index + 1}`, name: nameOf(step.name), request, assertions: reusableAssertions(step.assertions, request) };
  }) };
}
