/** Purpose: Tracks a browser execution and sends cancellation to its actual server runner. */

import { playgroundHeaders } from "./playground-request-client";

export function beginExecution(workspaceId?: string) {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  let cancelling = false;
  return {
    headers: { "x-studio-execution": id },
    signal: controller.signal,
    abort: () => controller.abort(),
    async cancel() {
      if (cancelling) return;
      cancelling = true;
      try {
        const response = await fetch("/api/playground/cancel", {
          method: "POST", headers: playgroundHeaders(workspaceId), body: JSON.stringify({ id }),
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) controller.abort();
      } catch { controller.abort(); }
    },
  };
}
