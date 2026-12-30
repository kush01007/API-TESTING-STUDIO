/** Purpose: Tracks a browser execution and sends cancellation to its actual server runner. */

import { playgroundHeaders } from "./playground-request-client";

export function beginExecution(workspaceId?: string, target?: Record<string, string>) {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  const headers = { ...target, "x-studio-execution": id };
  let cancelling = false;
  return {
    headers: headers,
    signal: controller.signal,
    abort: () => controller.abort(),
    async cancel() {
      if (cancelling) return;
      cancelling = true;
      try {
        const response = await fetch("/api/playground/cancel", {
          method: "POST", headers: { ...playgroundHeaders(workspaceId), ...headers }, body: JSON.stringify({ id }),
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) controller.abort();
      } catch { controller.abort(); }
    },
  };
}
