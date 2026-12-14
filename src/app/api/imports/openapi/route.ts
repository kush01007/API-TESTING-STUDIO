/**
 * Purpose: Validates and previews an uploaded OpenAPI specification without executing requests.
 */

import { isObject, playgroundJson, readPlaygroundJson } from "@/features/playground/playground-server";
import { importOperations } from "@/lib/imports/openApiMapping";
import { MAX_OPENAPI_BYTES } from "@/lib/imports/openApiParser";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundJson(request, 6 * MAX_OPENAPI_BYTES + 1024, false);
  if (!input.ok) return playgroundJson({ message: input.message }, input.status);
  const data = input.value;
  if (!isObject(data) || typeof data.source !== "string" || (data.format !== "json" && data.format !== "yaml")) {
    return playgroundJson({ message: "Upload a JSON or YAML OpenAPI specification." }, 400);
  }
  if (new TextEncoder().encode(data.source).length > MAX_OPENAPI_BYTES) {
    return playgroundJson({ message: "OpenAPI files are limited to 128 KiB." }, 413);
  }
  try {
    return playgroundJson({ operations: importOperations(data.source, data.format, data.advanced === true) });
  } catch (error) {
    return playgroundJson({ message: error instanceof Error ? error.message : "The OpenAPI document could not be imported." }, 400);
  }
}
