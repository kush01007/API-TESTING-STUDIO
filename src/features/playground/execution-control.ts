/** Purpose: Coordinates same-process cancellation for explicitly tracked development executions. */

import "server-only";

const key = Symbol.for("studio.active-executions");
type Entry = { controller: AbortController; active: boolean; expiry: number };
const registry = globalThis as typeof globalThis & { [key]?: Map<string, Entry> };
const runs = registry[key] ??= new Map();
const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function withExecution<T>(request: Request, userId: string, run: (signal: AbortSignal) => Promise<T>) {
  const id = request.headers.get("x-studio-execution");
  if (!id || !validId.test(id)) return run(request.signal);
  const scope = `${userId}/${id}`;
  const before = runs.get(scope);
  if (before?.active) return Promise.reject(new Error("An execution with this identifier is already running."));
  const controller = before && before.expiry > Date.now() ? before.controller : new AbortController();
  runs.set(scope, { controller, active: true, expiry: 0 });
  return run(AbortSignal.any([request.signal, controller.signal])).finally(() => runs.delete(scope));
}

export function cancelExecutionFor(userId: string, id: unknown) {
  if (typeof id !== "string" || !validId.test(id)) return false;
  const scope = `${userId}/${id}`;
  const before = runs.get(scope);
  if (before) before.controller.abort();
  else {
    // Cancellation can reach the route while the original request is still being validated.
    const now = Date.now();
    for (const [key, entry] of runs) if (!entry.active && entry.expiry < now) runs.delete(key);
    if (runs.size > 1024) return false;
    const controller = new AbortController();
    controller.abort();
    runs.set(scope, { controller, active: false, expiry: now + 60_000 });
  }
  return true;
}
