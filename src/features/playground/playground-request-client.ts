/**
 * Purpose: Shares the sandbox request transport used by the Playground and regression controls.
 */

import type { HttpRequest } from "@/engine/types/request.types";
import type { RequestExecutionResult } from "@/engine/types/response.types";

export async function sendPlaygroundRequest(config: HttpRequest): Promise<RequestExecutionResult> {
  const response = await fetch("/api/playground/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  const result = await response.json() as RequestExecutionResult;
  if (!result || !["response", "invalid-request", "network-error", "timeout"].includes(result.kind)) {
    throw new Error("The playground returned an unexpected response.");
  }
  return result;
}
