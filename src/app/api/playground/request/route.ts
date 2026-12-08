/**
 * Purpose: Validates and executes sandbox-only playground requests in Next.js development mode.
 */

import { executeRequest } from "@/engine/executor/requestExecutor";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { playgroundJson, readPlaygroundJson, validatePlaygroundRequest } from "@/features/playground/playground-server";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundJson(request);
  const config = input.ok ? validatePlaygroundRequest(input.value) : input;
  if (!config.ok) {
    return playgroundJson({ kind: "invalid-request", message: config.message, durationMs: 0 }, config.status);
  }

  const result = await executeRequest(config.value);
  const status = { response: 200, "invalid-request": 400, "network-error": 502, timeout: 504 }[result.kind];
  return playgroundJson(result.kind === "response" ? playgroundRedactor([config.value]).response(result) : result, status);
}
