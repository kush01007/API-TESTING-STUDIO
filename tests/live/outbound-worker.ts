/** Purpose: Holds a real execution lease in a separate process for the live cancellation check. */

import { workspaceDb } from "../../src/lib/db";
import { externalConfiguration } from "../../src/lib/security/outbound-config";
import { reserveSharedExecution } from "../../src/lib/security/outbound-store";

async function verify() {
  const [userId, workspaceId, executionSessionId, id] = process.argv.slice(2);
  const config = externalConfiguration();
  if (!config || !userId || !workspaceId || !executionSessionId || !id || !process.send) throw new Error();
  const lease = await reserveSharedExecution({ userId, workspaceId, executionSessionId }, id, config);
  const timer = setTimeout(() => process.exit(2), 12_000);
  try {
    const outcome = new Promise<string>((resolve) => {
      if (lease.signal.aborted) resolve(lease.signal.reason?.name);
      else lease.signal.addEventListener("abort", () => resolve(lease.signal.reason?.name), { once: true });
    });
    process.send("ready");
    if (await outcome !== "AbortError") throw new Error();
    process.send("cancelled");
  } finally {
    clearTimeout(timer);
    await lease.release?.();
    await workspaceDb().$disconnect();
  }
}

void verify().catch(() => { process.exitCode = 1; });
