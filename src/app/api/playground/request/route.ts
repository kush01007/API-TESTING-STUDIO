/**
 * Purpose: Validates and executes sandbox-only playground requests in Next.js development mode.
 */

import { executeRequest } from "@/engine/executor/requestExecutor";
import { playgroundRedactor } from "@/features/playground/playground-output-redaction";
import { playgroundJson, readPlaygroundExecution, resolvePlaygroundRequest } from "@/features/playground/playground-server";

export async function POST(request: Request): Promise<Response> {
  const input = await readPlaygroundExecution(request);
  const secrets = input.ok ? input.value.secretValues : [];
  const config = input.ok ? resolvePlaygroundRequest(input.value.data, input.value.bindings) : input;
  if (!config.ok) {
    return playgroundJson({ kind: "invalid-request", message: playgroundRedactor([], secrets).text(config.message), durationMs: 0 }, config.status);
  }

  const result = await executeRequest(config.value);
  const status = { response: 200, "invalid-request": 400, "network-error": 502, timeout: 504 }[result.kind];
  const redact = playgroundRedactor([config.value], secrets, result.kind === "response" ? [result] : []);
  return playgroundJson(result.kind === "response" ? redact.response(result) : { ...result, message: redact.text(result.message) }, status);
}
