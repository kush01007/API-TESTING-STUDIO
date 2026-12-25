/** Purpose: Starts the Studio execution worker and signals cooperative shutdown. */

import "dotenv/config";
import { runCiWorker } from "../src/services/ci-worker";
import { idOf } from "../src/features/workspace/workspace-data";

const runtime = process.env as Record<string, string | undefined>;
if (runtime.NODE_ENV !== "development") runtime.NODE_ENV = "production";
const shutdown = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => shutdown.abort());
const scoped = process.env.STUDIO_CI_WORKSPACE_SCOPE;
void Promise.resolve().then(() => runCiWorker(shutdown.signal, scoped === undefined ? undefined : idOf(scoped))).catch(() => {
  console.error("Studio worker startup failed. Check PostgreSQL, the environment key and production egress configuration.");
  process.exitCode = 1;
});
