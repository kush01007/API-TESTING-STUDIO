/**
 * Purpose: Extracts values from API responses for use in subsequent workflow steps.
 */

import { readBodyField } from "../assertions/bodyAssertion";
import type { JsonValue } from "../types/request.types";
import type { HttpResponse } from "../types/response.types";
import type { VariableExtraction, WorkflowVariable } from "../types/workflow.types";

const unsafeNames = new Set(["__proto__", "constructor", "prototype"]);
export const VARIABLE_NAME = "[A-Za-z_][A-Za-z0-9_]{0,63}";
const validName = new RegExp(`^${VARIABLE_NAME}$`);

export function isVariableName(name: string): boolean {
  return validName.test(name) && !unsafeNames.has(name);
}

export function extractVariable(response: HttpResponse, extraction: VariableExtraction): WorkflowVariable {
  const { name, path } = extraction;
  if (!isVariableName(name)) throw new Error("Use a simple, safe variable name.");

  let value: JsonValue | undefined;
  if (path === "body" || path.startsWith("body.")) {
    const parts = path === "body" ? [] : path.slice(5).split(".");
    if (parts.some((part) => !part || unsafeNames.has(part)) || parts.length > 40) {
      throw new Error(`Invalid body extraction path for variable ${name}.`);
    }
    const mediaType = response.headers.find(([key]) => key.toLowerCase() === "content-type")?.[1].split(";", 1)[0].trim().toLowerCase();
    if (response.capture?.binary || response.capture?.complete === false ||
        response.bodyFormat === "text" || (response.bodyFormat === undefined && mediaType !== "application/json" && !mediaType?.endsWith("+json"))) {
      throw new Error(`Variable ${name} needs a JSON response body.`);
    }
    value = readBodyField(response.body, parts.map((part) => /^(0|[1-9]\d*)$/.test(part) ? Number(part) : part));
  } else if (path.startsWith("headers.")) {
    const header = path.slice(8).toLowerCase();
    if (!/^[!#$%&'*+.^_\x60|~\w-]+$/.test(header) || unsafeNames.has(header)) {
      throw new Error(`Invalid header extraction path for variable ${name}.`);
    }
    value = response.headers.find(([key]) => key.toLowerCase() === header)?.[1];
  } else {
    throw new Error(`Variable ${name} needs a path starting with body or headers.`);
  }
  if (value === undefined) throw new Error(`Extraction path did not match a value for ${name}.`);
  return { name, path, sensitive: extraction.sensitive, value };
}
