/** Purpose: Authorizes workspace AI policy and atomically reserves shared provider usage. */

import "server-only";
import { createHash } from "node:crypto";
import { Prisma, type WorkspaceAi } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";
import { decryptEnvironmentSecret, encryptEnvironmentSecret, environmentSecretStorageAvailable, type EncryptedSecret } from "@/lib/security/environment-secrets";
import { freeOnly, platformProvider, platformCredential, providerFor, sandPrivacy, sandModel, type ProviderName, type AiModel, type AiUsage } from "@/ai/client";
import { storedJson } from "./automation.service";
import { inWorkspace, recordWorkspaceActivity, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

export const aiEnabled = () => process.env.STUDIO_AI_ENABLED === "true";
const slot = (name: ProviderName) => name + "-provider";
const since = () => { const now = new Date(); now.setUTCHours(0, 0, 0, 0); return now; };
const minute = () => new Date(Date.now() - 60_000);
const chosen = (row: WorkspaceAi | null): ProviderName => row?.provider === "sandbase" ? "sandbase" : row?.provider === "openrouter" ? "openrouter" : platformProvider();
const budget = () => Math.floor(Number(process.env.STUDIO_AI_PLATFORM_DAILY_USD ?? "0") * 1_000_000);
export const limits = { perMinute: 4, workspaceDaily: 60, globalDaily: 1000, active: 8 };

export function defaultWorkspaceAi(row: WorkspaceAi | null) {
  const config = platformCredential(platformProvider());
  return !row && aiEnabled() && Boolean(config.key && config.model);
}

export function effectiveAi(row: WorkspaceAi | null, type?: WorkspaceAccess["type"]) {
  const automatic = type ? defaultWorkspaceAi(row) : false;
  const provider = chosen(row);
  return { provider, enabled: aiEnabled() && (row?.enabled ?? automatic), automatic, model: row?.model ?? platformCredential(provider).model,
    allowEditors: row?.allowEditors ?? automatic, zeroRetention: row?.zeroRetention ?? false,
    keyMode: row?.encryptedKey ? "workspace" as const : "platform" as const };
}
export function aiKey(workspaceId: string, row: WorkspaceAi | null) {
  const name = chosen(row);
  const key = row?.encryptedKey ? decryptEnvironmentSecret(row.encryptedKey as EncryptedSecret, workspaceId, slot(name)) : platformCredential(name).key;
  if (!key) throw jsonResponse({ message: "Configure a provider API key before generating tests." }, 409);
  return key;
}
export function requireAi(access: WorkspaceAccess, row: WorkspaceAi | null) {
  const settings = effectiveAi(row, access.type);
  if (!settings.enabled) throw jsonResponse({ message: "AI generation is disabled. Ask a workspace owner to review AI settings." }, 409);
  if (access.role !== "OWNER" && (access.role !== "EDITOR" || !settings.allowEditors)) {
    throw jsonResponse({ message: "Your workspace role does not have permission to generate with AI." }, 403);
  }
  if (settings.provider === "sandbase" && settings.zeroRetention) throw jsonResponse({ message: sandPrivacy }, 409);
  return settings;
}

export function sharingPolicy(access: WorkspaceAccess, row: WorkspaceAi | null, projectId: string) {
  const settings = effectiveAi(row, access.type);
  const privacyBlock = settings.provider === "sandbase" && settings.zeroRetention ? sandPrivacy : null;
  const available = settings.enabled && !privacyBlock && Boolean(settings.model && (row?.encryptedKey || platformCredential(settings.provider).key))
    && (access.role === "OWNER" || access.role === "EDITOR" && settings.allowEditors);
  const policy = createHash("sha256").update(JSON.stringify(["sharing-v1", access.userId, access.id, projectId,
    settings.provider, settings.zeroRetention, settings.model, settings.keyMode, row?.updatedAt])).digest("hex");
  return { available, privacyBlock, policy, zeroRetention: settings.zeroRetention, provider: settings.provider };
}

export function checkSharing(access: WorkspaceAccess, row: WorkspaceAi | null, projectId: string, consent: unknown, scope: string) {
  const policy = sharingPolicy(access, row, projectId);
  if (consent !== policy.policy + ":" + scope) throw jsonResponse({ message: "Review the current AI privacy terms before sharing this context." }, 409);
}

export async function aiSettings(tx: WorkspaceTransaction, access: WorkspaceAccess, projectId = "", existing?: WorkspaceAi | null) {
  const row = existing === undefined ? await tx.workspaceAi.findUnique({ where: { workspaceId: access.id } }) : existing;
  const [requests, accountRequests] = await Promise.all([
    tx.aiUsage.count({ where: { workspaceId: access.id, openedAt: { gte: since() }, state: { notIn: ["attempt", "released"] } } }),
    tx.aiUsage.count({ where: { actorId: access.userId, openedAt: { gte: minute() }, state: { notIn: ["attempt", "released"] } } }),
  ]);
  const effective = effectiveAi(row, access.type);
  return { ...effective, ...sharingPolicy(access, row, projectId), modelOverride: row?.model ?? "", deploymentEnabled: aiEnabled(), workspaceEnabled: row?.enabled ?? effective.automatic,
    platform: platformProvider(),
    encryptionAvailable: environmentSecretStorageAvailable(), keyConfigured: Boolean(row?.encryptedKey || platformCredential(effective.provider).key),
    workspaceKey: Boolean(row?.encryptedKey), personal: access.type !== "TEAM", canManage: access.role === "OWNER", freeOnly: freeOnly(),
    requests, limit: limits.workspaceDaily, accountRequests, accountLimit: limits.perMinute, deploymentLimit: limits.globalDaily, concurrencyLimit: limits.active };
}

export async function changeAiSettings(workspaceId: string, userId: string, data: Record<string, unknown>, signal: AbortSignal) {
  // Permission is checked before a provider connection and again before saving settings.
  const previous = await inWorkspace(workspaceId, userId, "admin", async (tx) =>
    tx.workspaceAi.findUnique({ where: { workspaceId } }), false);
  if (typeof data.enabled !== "boolean" || typeof data.allowEditors !== "boolean" || typeof data.zeroRetention !== "boolean"
    || typeof data.model !== "string" || data.model.length > 150 || (data.key !== undefined && typeof data.key !== "string")) {
    throw jsonResponse({ message: "Review the AI settings fields." }, 400);
  }
  const provider = data.provider ?? chosen(previous);
  if (provider !== "openrouter" && provider !== "sandbase") throw jsonResponse({ message: "Choose a supported provider." }, 400);
  if (provider === "sandbase" && data.zeroRetention) throw jsonResponse({ message: sandPrivacy }, 409);
  const switching = provider !== chosen(previous);
  const model = data.model.trim();
  if (provider === "sandbase" && model && model !== sandModel) throw jsonResponse({ message: "Choose the supported SandBase model." }, 400);
  if (provider === "openrouter" && model && (switching || model !== previous?.model) && (!aiEnabled() || !(await providerFor(provider).models(signal)).some((entry) => entry.id === model))) {
    throw jsonResponse({ message: "Choose a supported, authorized structured-output model." }, 400);
  }
  const key = typeof data.key === "string" ? data.key.trim() : "";
  if (key && !/^[A-Za-z0-9_.-]{24,256}$/.test(key)) throw jsonResponse({ message: "Enter a valid provider API key." }, 400);
  if (switching && previous?.encryptedKey && !key && data.removeKey !== true) throw jsonResponse({ message: "Replace or remove the previous provider key before switching." }, 409);
  if (key && (key === platformCredential(provider === "sandbase" ? "openrouter" : "sandbase").key ||
    switching && previous?.encryptedKey && key === aiKey(workspaceId, previous))) throw jsonResponse({ message: "Use a separate key for each provider." }, 400);
  if (key && data.removeKey === true) throw jsonResponse({ message: "Choose either key replacement or removal." }, 400);
  const encryptedKey = key ? storedJson(encryptEnvironmentSecret(key, workspaceId, slot(provider)))
    : data.removeKey === true ? Prisma.DbNull : undefined;
  const values = { provider, enabled: data.enabled, allowEditors: data.allowEditors, zeroRetention: data.zeroRetention,
    model: model || null, ...(encryptedKey !== undefined && { encryptedKey }) };
  return inWorkspace(workspaceId, userId, "admin", async (tx, access) => {
    const current = await tx.workspaceAi.findUnique({ where: { workspaceId }, select: { updatedAt: true } });
    if (Number(current?.updatedAt ?? 0) !== Number(previous?.updatedAt ?? 0)) {
      throw jsonResponse({ message: "AI settings changed. Reload them before saving." }, 409);
    }
    await tx.workspaceAi.upsert({ where: { workspaceId }, create: { workspaceId, ...values }, update: values });
    if (access.type === "TEAM") await recordWorkspaceActivity(tx, access, "updated", "AI settings", workspaceId);
    return aiSettings(tx, access);
  });
}

export function reserveAiUsage(access: WorkspaceAccess, model: string, keyMode: string, estimated: number) {
  const dailyBudget = budget();
  return workspaceDb().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(742603,1)::text`;
    const now = new Date();
    const byDay = { openedAt: { gte: since() }, state: { notIn: ["attempt", "released"] } };
    const [account, workspace, global, active] = await Promise.all([
      tx.aiUsage.count({ where: { openedAt: { gte: minute() }, actorId: access.userId, state: { notIn: ["attempt", "released"] } } }),
      tx.aiUsage.count({ where: { ...byDay, workspaceId: access.id } }),
      tx.aiUsage.count({ where: byDay }),
      tx.aiUsage.count({ where: { state: "reserved", expiresAt: { gt: now } } }),
    ]);
    const restriction = account >= limits.perMinute ? "Studio account limit (rolling minute)" : workspace >= limits.workspaceDaily
      ? "Studio workspace limit (UTC day)" : global >= limits.globalDaily ? "Studio deployment limit (UTC day)" : active >= limits.active
        ? "Studio concurrent generation limit" : undefined;
    async function exhausted(message: string) {
      const hour = now.toISOString().slice(0, 13);
      await tx.$queryRaw`SELECT studio_alert(${access.id}::uuid,NULL,NULL,NULL,${"quota:" + hour},'quota','warning','AI quota reached',${message})::text`;
      return null;
    }
    if (restriction) return exhausted(`${restriction} reached. Try again later.`);
    if (keyMode === "platform" && estimated > 0) {
      const { _sum } = await tx.aiUsage.aggregate({ where: { ...byDay, keyMode }, _sum: { microdollars: true } });
      if (!Number.isSafeInteger(dailyBudget) || dailyBudget <= 0 || (_sum.microdollars ?? 0) + estimated > dailyBudget) {
        return exhausted("The platform AI spending cap would be exceeded.");
      }
    }
    return tx.aiUsage.create({ data: { workspaceId: access.id, actorId: access.userId, model, keyMode,
      expiresAt: new Date(+now + 60_000), state: "reserved", microdollars: estimated }, select: { id: true } });
  }).then((reservation) => {
    if (!reservation) throw jsonResponse({ message: "Studio AI quota reached. Review usage in Manage → AI." }, 429, { "Retry-After": "60" });
    return reservation;
  });
}

// Rejected submissions count toward abuse prevention, independently of billable generation.
export async function limitAiAttempts(workspaceId: string, actorId: string) {
  await inWorkspace(workspaceId, actorId, "edit", async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(742604,hashtext(${actorId}))::text`;
    const where = { actorId, state: "attempt" };
    await tx.aiUsage.deleteMany({ where: { ...where, openedAt: { lt: minute() } } });
    if (await tx.aiUsage.count({ where }) >= 12) throw jsonResponse({ message: "Too many AI submissions. Try again in a minute." }, 429, { "Retry-After": "60" });
    await tx.aiUsage.create({ data: { ...where, workspaceId, model: "submission", keyMode: "none", microdollars: 0, expiresAt: new Date(Date.now() + 60_000) } });
  }, false);
}

export async function finishAiUsage(id: string, state: "completed" | "failed" | "cancelled" | "released", usage?: AiUsage) {
  await workspaceDb().aiUsage.updateMany({ where: { id, state: "reserved" }, data: {
    state, tokens: usage?.tokens, microdollars: state === "released" ? 0 : usage?.microdollars,
  } }).catch(() => {});
}

export function aiReservation(model: AiModel, inputBytes: number, outputTokens: number) {
  const estimate = Math.ceil((inputBytes * model.prompt + outputTokens * model.completion) * 1_000_000);
  if (!Number.isSafeInteger(estimate) || estimate < 0 || estimate > 10_000_000) {
    throw jsonResponse({ message: "The selected AI model exceeds the per-request spending limit." }, 409);
  }
  return estimate;
}

export async function testAiConnection(workspaceId: string, userId: string, signal: AbortSignal) {
  if (!aiEnabled()) throw jsonResponse({ message: "AI is disabled on this deployment." }, 409);
  const { row, access } = await inWorkspace(workspaceId, userId, "admin", async (tx, access) =>
    ({ row: await tx.workspaceAi.findUnique({ where: { workspaceId } }), access }), false);
  const key = aiKey(workspaceId, row);
  const usage = await reserveAiUsage(access, "connection", effectiveAi(row).keyMode, 0);
  try {
    const { model, provider } = effectiveAi(row, access.type);
    if (provider === "sandbase" && model !== sandModel) throw jsonResponse({ message: "Configure the supported SandBase model before testing." }, 409);
    const client = providerFor(provider);
    const keyBudget = await client.test(key, signal);
    const compatible = Boolean(model && (await client.models(signal, key)).some(({ id }) => id === model));
    await finishAiUsage(usage.id, "completed", { tokens: 0, microdollars: 0 });
    return { connected: true, compatible, provider, privacyBlock: provider === "sandbase" && row?.zeroRetention ? sandPrivacy : null, keyBudget: row?.encryptedKey ? keyBudget : undefined };
  }
  catch (error) { await finishAiUsage(usage.id, "failed"); throw error; }
}
