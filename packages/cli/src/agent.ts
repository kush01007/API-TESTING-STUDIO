/** Purpose: Pairs a private device and runs its authenticated outbound-only lease loop. */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { credential } from "./credentials.js";
import { executeLocal, localPolicy } from "./agent-transport.js";
import { agentTypes, agentVersion, failures, leaseMs, permits, sign, signed, uuid, type Permissions, type Task } from "../../../src/engine/local/protocol";

type Options = { allow?: string[]; secret?: string[]; ca?: string; name?: string; headless?: boolean; workspace?: string; project?: string; types?: string };
type Message = { id?: string; userId?: string; pending?: boolean; connected?: boolean; task?: Task; signature?: string; cancelled?: boolean; ok?: boolean; proof?: string };
const print = (text: string) => process.stdout.write(text + "\n");

export function agentChannel(server: string, token: string) {
  return async (action: string, args: object = {}): Promise<Message> => {
    let response: Response;
    try {
      response = await fetch(server + "/api/agent", { method: "POST", redirect: "error", signal: AbortSignal.timeout(4700),
        headers: { authorization: "Bearer studio_agent_" + token, "content-type": "application/json" }, body: JSON.stringify({ action, ...args }) });
    } catch { throw new Error("Studio is unreachable. Check the origin, DNS, TLS and network."); }
    if (response.status === 401) throw new Error("Device authorization expired or was revoked. Pair again.");
    if (response.status === 503) throw new Error("Studio is unreachable. The device service is temporarily unavailable.");
    if (response.status === 409) throw new Error("Device session disconnected or already active. Check agent status.");
    if (!response.ok) throw new Error("Studio could not authorize the agent operation.");
    return await response.json() as Message;
  };
}

export function acceptTask(task: Task, signature: unknown, token: string, session: string, identity: Message, policy: Permissions, seen: Map<string, number>) {
  const now = Date.now();
  for (const [id, expiry] of seen) if (expiry <= now) seen.delete(id);
  if (!signed(token, task, signature) || task.session !== session || task.deviceId !== identity.id || task.userId !== identity.userId ||
    ![task.id, task.lease, task.sessionId, task.executionId, task.projectId, task.workspaceId].every(uuid) ||
    !Number.isSafeInteger(task.expires) || task.expires <= now || task.expires > now + 35_000 ||
    seen.has(task.id) || seen.size >= 512 || !permits(policy, task)) return false;
  seen.set(task.id, task.expires);
  return true;
}

export async function runAgent(server: string, token: string, options: Options, stop: AbortSignal) {
  const policy = await localPolicy(options.allow ?? [], options.secret, options.ca);
  const types = options.types?.split(",") ?? (options.headless ? [] : [...agentTypes]);
  if (!types.length || types.some((type) => !agentTypes.some((allowed) => type === allowed)) ||
      options.headless && (!uuid(options.workspace) || !uuid(options.project) || types.includes("assert") || types.includes("case")))
    throw new Error("Headless mode requires --workspace UUID --project UUID --types request,suites,workflows,baselines.");
  const permissions: Permissions = { origins: [...policy.pinned.keys()], headless: !!options.headless,
    workspace: options.workspace, project: options.project, types };
  const session = randomUUID();
  const send = agentChannel(server, token);
  const start = () => send("start", { session, permissions, version: agentVersion });
  const identity = await start().catch(async (error) => {
    if (!(error instanceof Error && error.message.startsWith("Studio is unreachable"))) throw error;
    await sleep(1200, undefined, { signal: stop });
    return start();
  });
  print("Connected · " + identity.id + " · " + (permissions.headless ? "headless" : "interactive") + " · " + permissions.origins.join(", "));
  const seen = new Map<string, number>();
  let failuresInRow = 0;
  let idlePolls = 0;
  try {
    while (!stop.aborted) {
      let next: Message;
      try { next = await send("poll", { session }); failuresInRow = 0; }
      catch (error) {
        if (++failuresInRow >= 3 || !(error instanceof Error && error.message.startsWith("Studio is unreachable"))) throw error;
        await sleep(1000 * failuresInRow);
        continue;
      }
      const task = next.task;
      if (!task) {
        const interval = next.cancelled ? 500 : Math.min(4500, 2200 + ++idlePolls * 350);
        await sleep(interval, undefined, { signal: stop }).catch(() => undefined);
        continue;
      }
      idlePolls = 0;
      if (!acceptTask(task, next.signature, token, session, identity, permissions, seen)) throw new Error("Rejected an unauthorized, expired or repeated device job.");
      const { id, lease } = task;
      const controller = new AbortController();
      const signal = AbortSignal.any([stop, controller.signal]);
      let until = Date.now() + leaseMs - 1000;
      const renew = async () => {
        while (!signal.aborted) {
          await sleep(1800, undefined, { signal }).catch(() => undefined);
          if (signal.aborted) return;
          const requested = Date.now();
          const response = await send("renew", { id, lease, session }).catch(() => undefined);
          if (!response?.ok || Date.now() >= until) { controller.abort(); return; }
          until = requested + leaseMs - 1000;
        }
      };
      const heartbeat = renew();
      const result = await executeLocal(task, policy, signal).finally(() => controller.abort());
      await heartbeat;
      if (!stop.aborted && Date.now() < until) {
        const reply = await send("finish", { id, lease, session, result, signature: sign(token, [id, session, lease, result]) });
        print(id + " · " + task.kind + " · " + (reply.cancelled ? "Cancelled" : "failure" in result ? failures[result.failure] : "HTTP " + result.status));
      }
    }
  } finally { await send("stop", { session }).catch(() => undefined); }
}

export async function agentCommand(subject: string, server: string, profile: string, options: Options, readCode: () => Promise<string>) {
  const key = "agent/" + profile;
  if (subject === "pair") {
    const token = randomBytes(32).toString("base64url");
    const send = agentChannel(server, token);
    const pair = await send("claim", { code: await readCode(), name: options.name ?? hostname(), platform: process.platform, version: agentVersion });
    const proof = createHash("sha256").update(token).digest("hex");
    if (pair.proof !== proof) throw new Error("Device fingerprint mismatch.");
    print("Approve this device in Manage → Integrations. Match fingerprint " + proof.slice(0, 12).toUpperCase());
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      await sleep(2500);
      if ((await send("status")).pending) continue;
      if (await credential(server, key, "store", token) === undefined) {
        await send("remove").catch(() => undefined);
        throw new Error("Secure storage is unavailable. Unlock the system credential store and pair again.");
      }
      print("Paired · " + pair.id + " · Start with studio agent start --allow ORIGIN");
      return;
    }
    throw new Error("Pairing expired.");
  }
  const token = await credential(server, key, "read");
  if (!token) throw new Error("Run studio agent pair first for this profile.");
  const send = agentChannel(server, token);
  if (subject === "status" || subject === "diagnose") {
    const info = await send("status");
    print(JSON.stringify({ ...info, studio: server, cli: agentVersion, platform: process.platform }, null, 2));
    if (subject === "diagnose" && options.allow?.length) {
      await localPolicy(options.allow, options.secret, options.ca);
      print("Origin, DNS and local configuration checks passed.");
    }
  } else if (subject === "stop" || subject === "disconnect" || subject === "remove") {
    if (subject === "remove") {
      await send("remove").catch((error) => {
        if (!(error instanceof Error) || !error.message.startsWith("Device authorization expired")) throw error;
      });
      await credential(server, key, "delete");
    } else await send("stop");
    print(subject === "remove" ? "Registration removed." : "Device disconnected.");
  } else if (subject === "start") {
    const controller = new AbortController();
    const shutdown = () => controller.abort();
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    try { await runAgent(server, token, options, controller.signal); }
    finally { process.off("SIGINT", shutdown); process.off("SIGTERM", shutdown); }
  } else throw new Error("Choose agent pair, start, status, diagnose, stop, disconnect or remove.");
}
