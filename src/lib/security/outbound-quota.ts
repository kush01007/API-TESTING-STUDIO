/** Purpose: Bounds active execution groups and outbound hop attempts within one server process. */

import "server-only";
import { TransportError } from "@/engine/executor/requestExecutor";
import type { ExternalConfiguration } from "./outbound-config";

type Limits = ExternalConfiguration["limits"];
export type ExecutionActor = { userId: string; workspaceId?: string };
const key = Symbol.for("studio.outbound-quotas");
type Active = { global: number; accounts: Map<string, number>; workspaces: Map<string, number> };
type Quota = {
  active: Active; minute: number; accounts: Map<string, number>; workspaces: Map<string, number>;
  hosts: Map<string, number>; addresses: Map<string, number>; total: number;
};
const registry = globalThis as typeof globalThis & { [key]?: Quota };
const quota = registry[key] ??= { active: { global: 0, accounts: new Map(), workspaces: new Map() }, minute: -1,
  accounts: new Map(), workspaces: new Map(), hosts: new Map(), addresses: new Map(), total: 0 };

export function reserveExternalRun(actor: ExecutionActor & { workspaceId: string }, limits: Limits) {
  const { active } = quota;
  const workspaceId = actor.workspaceId.toLowerCase();
  const account = active.accounts.get(actor.userId) ?? 0;
  const workspace = active.workspaces.get(workspaceId) ?? 0;
  if (active.global >= limits.GLOBAL_CONCURRENT || account >= limits.ACCOUNT_CONCURRENT || workspace >= limits.WORKSPACE_CONCURRENT) return;
  active.global++;
  active.accounts.set(actor.userId, account + 1);
  active.workspaces.set(workspaceId, workspace + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active.global--;
    for (const [map, id] of [[active.accounts, actor.userId], [active.workspaces, workspaceId]] as const) {
      const left = (map.get(id) ?? 1) - 1;
      if (left) map.set(id, left);
      else map.delete(id);
    }
  };
}

function advanceWindow(now: number) {
  const minute = Math.floor(now / 60_000);
  if (quota.minute !== minute) {
    quota.minute = minute;
    quota.accounts.clear();
    quota.workspaces.clear();
    quota.hosts.clear();
    quota.addresses.clear();
    quota.total = 0;
  }
}

const rateError = () => new TransportError("rate-limit", "External request limit reached. Wait until the next minute and retry.");

export function chargeExternalHop(actor: ExecutionActor & { workspaceId: string }, limits: Limits, now = Date.now(), hostname?: string) {
  advanceWindow(now);
  const account = quota.accounts.get(actor.userId) ?? 0;
  const workspaceId = actor.workspaceId.toLowerCase();
  const workspace = quota.workspaces.get(workspaceId) ?? 0;
  const host = hostname ? quota.hosts.get(hostname) ?? 0 : 0;
  if (account >= limits.ACCOUNT_HOPS_PER_MINUTE || workspace >= limits.WORKSPACE_HOPS_PER_MINUTE ||
    quota.total >= limits.GLOBAL_HOPS_PER_MINUTE || host >= limits.DESTINATION_HOPS_PER_MINUTE) throw rateError();
  quota.total++;
  if (hostname) quota.hosts.set(hostname, host + 1);
  quota.accounts.set(actor.userId, account + 1);
  quota.workspaces.set(workspaceId, workspace + 1);
}

export function chargeExternalAddress(address: string, limits: Limits) {
  advanceWindow(Date.now());
  const used = quota.addresses.get(address) ?? 0;
  if (used >= limits.DESTINATION_HOPS_PER_MINUTE) throw rateError();
  quota.addresses.set(address, used + 1);
}
