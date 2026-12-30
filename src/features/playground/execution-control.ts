/** Purpose: Routes hosted work through shared leases and retains local sandbox cancellation. */

import "server-only";
import { jsonResponse } from "@/lib/http";
import { externalConfiguration, workspacePermitted } from "@/lib/security/outbound-config";
import { chargeExternalAddress, chargeExternalHop, reserveExternalRun, type ExecutionActor } from "@/lib/security/outbound-quota";
import { cancelSharedExecution, reserveSharedExecution, type ExecutionPermit } from "@/lib/security/outbound-store";
import { TransportError } from "@/engine/executor/requestExecutor";
import { admitLocal, cancelLocal } from "@/services/local-transport";
import { observe } from "@/lib/operations";
import type { LocalScope } from "@/engine/local/protocol";

const key = Symbol.for("studio.active-executions");
type Entry = { controller: AbortController; active: boolean; expiry: number };
const registry = globalThis as typeof globalThis & { [key]?: Map<string, Entry> };
const runs = registry[key] ??= new Map();
const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

type Actor = ExecutionActor & { local?: LocalScope; executionSessionId?: string };

export async function withExecution<T>(request: Request, actor: Actor, run: (signal: AbortSignal, permit?: ExecutionPermit) => Promise<T>) {
  const start = performance.now();
  let failed = true;
  try {
    const response = await executeScoped(request, actor, run);
    failed = response instanceof Response && !response.ok;
    return response;
  } finally { observe("execution", performance.now() - start, failed); }
}

async function executeScoped<T>(request: Request, actor: Actor, run: (signal: AbortSignal, permit?: ExecutionPermit) => Promise<T>) {
  const id = request.headers.get("x-studio-execution");
  if (actor.local) {
    await admitLocal(actor.local);
    return run(AbortSignal.any([request.signal, AbortSignal.timeout(120_000)]));
  }
  const config = externalConfiguration();
  const workspaceId = actor.workspaceId;
  const external = config && workspaceId && workspacePermitted(config, workspaceId);
  if (external && config.control === "postgres") {
    if (!id || !validId.test(id)) throw jsonResponse({ message: "Provide a new execution UUID in X-Studio-Execution." }, 400);
    if (!actor.executionSessionId) throw jsonResponse({ message: "A current verified session is required for external execution." }, 423);
    const deadline = AbortSignal.timeout(config.limits.RUN_MS);
    let lease: Awaited<ReturnType<typeof reserveSharedExecution>>;
    try {
      lease = await reserveSharedExecution({ userId: actor.userId, workspaceId, executionSessionId: actor.executionSessionId }, id, config);
    } catch (error) {
      if (error instanceof Response) throw error;
      throw jsonResponse({ message: "Shared execution controls are unavailable. Retry when the service recovers." }, 503);
    }
    try {
      return await run(AbortSignal.any([request.signal, lease.signal, deadline]), lease.permit);
    } finally {
      await lease.release?.();
    }
  }
  if (process.env.NODE_ENV !== "development") return run(request.signal);
  const scope = id && validId.test(id) ? `${actor.userId}/${actor.workspaceId ?? "sandbox"}/${id.toLowerCase()}` : undefined;
  const before = scope ? runs.get(scope) : undefined;
  if (before?.active) throw jsonResponse({ message: "An execution with this identifier is already running." }, 409);
  const release = external ? reserveExternalRun({ userId: actor.userId, workspaceId }, config.limits) : undefined;
  if (external && !release) throw jsonResponse({ message: "Too many executions are active. Wait for an execution to finish and retry." }, 429, { "Retry-After": "3" });
  const controller = before && before.expiry > Date.now() ? before.controller : new AbortController();
  if (scope) runs.set(scope, { controller, active: true, expiry: 0 });
  try {
    const signal = AbortSignal.any([request.signal, controller.signal, ...(external ? [AbortSignal.timeout(config.limits.RUN_MS)] : [])]);
    let hops = 0;
    const permit: ExecutionPermit | undefined = external ? {
      beforeDns(_project, hostname) {
        try {
          if (++hops > config.limits.HOPS_PER_RUN) throw new TransportError("rate-limit", "This run reached its outbound request budget.");
          chargeExternalHop({ userId: actor.userId, workspaceId }, config.limits, Date.now(), hostname);
        } catch (error) { controller.abort(error); throw error; }
      },
      beforeConnect(_project, address) {
        try { chargeExternalAddress(address, config.limits); }
        catch (error) { controller.abort(error); throw error; }
      },
    } : undefined;
    return await run(signal, permit);
  } finally {
    if (scope) runs.delete(scope);
    release?.();
  }
}

export async function cancelExecutionFor(actor: Actor, id: unknown) {
  if (typeof id !== "string" || !validId.test(id)) return false;
  if (actor.local) {
    if (id !== actor.local.executionId) return false;
    await cancelLocal(actor.local);
    return true;
  }
  const config = externalConfiguration();
  const workspaceId = actor.workspaceId;
  if (config?.control === "postgres" && workspaceId && workspacePermitted(config, workspaceId)) {
    try { return await cancelSharedExecution({ userId: actor.userId, workspaceId }, id); }
    catch (error) {
      if (error instanceof Response) throw error;
      throw jsonResponse({ message: "Shared cancellation is unavailable. The active lease will expire." }, 503);
    }
  }
  if (process.env.NODE_ENV !== "development") return false;
  const scope = `${actor.userId}/${workspaceId ?? "sandbox"}/${id.toLowerCase()}`;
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
