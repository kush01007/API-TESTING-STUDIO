/** Purpose: Offers recipient-scoped inbox actions and Owner-managed alert policies. */

import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { alertKinds, channels, severities } from "@/features/workspace/notification-data";
import { idOf, nameOf, optionalId, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { jsonResponse } from "@/lib/http";
import { emailDeliveryConfigured } from "@/lib/email/brevo";
import { encryptEnvironmentSecret } from "@/lib/security/environment-secrets";
import { destination } from "./alert-destination";
import { workspaceNotFound, type WorkspaceAccess, type WorkspaceTransaction } from "./workspace-access";

const invalid = () => new WorkspaceInputError("Review the notification settings.");
const pageSize = 20;
const integer = (value: unknown, min: number, max: number) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw invalid();
  return value;
};
const until = (minutes: unknown) => minutes ? new Date(Date.now() + integer(minutes, 1, 43200) * 60000) : null;
const safeRetry = (reason: string | null, attempts: number) => attempts < 4 && /^Destination returned HTTP (429|408)\.$/.test(reason ?? "");
const recipient = (access: WorkspaceAccess) => ({ userId: access.userId, event: { workspaceId: access.id } });
const channelFields = { id: true, name: true, kind: true, revision: true, enabled: true };

export async function readNotifications(tx: WorkspaceTransaction, access: WorkspaceAccess, params: URLSearchParams) {
  const workspaceId = access.id, userId = access.userId;
  const offset = (Math.min(1000, Math.max(1, Number.parseInt(params.get("page") || "1") || 1)) - 1) * pageSize;
  if (params.has("settings")) {
    const preferences = await tx.notificationPreference.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } }) ??
      { enabled: true, email: false, timezone: "UTC", quietFrom: null, quietTo: null, snoozeUntil: null };
    if (access.role !== "OWNER") return { preferences, owner: false };
    const [destinations, rules, projects, targets, deliveries] = await Promise.all([
      tx.alertChannel.findMany({ where: { workspaceId }, select: channelFields, orderBy: { name: "asc" } }),
      tx.alertRule.findMany({ where: { workspaceId }, orderBy: { name: "asc" } }),
      tx.project.findMany({ where: { workspaceId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      tx.testSchedule.findMany({ where: { workspaceId }, select: { id: true, name: true, projectId: true }, orderBy: { name: "asc" } }),
      tx.alertDelivery.findMany({ where: { workspaceId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: pageSize + 1,
        select: { id: true, label: true, attempts: true, state: true, createdAt: true, reason: true, event: { select: { title: true, kind: true } } } }),
    ]);
    return { preferences, owner: true, destinations, rules, projects, targets, more: deliveries.length > pageSize,
      deliveries: deliveries.slice(0, pageSize).map((row) => ({ ...row, retryable: row.state === "Failed" && safeRetry(row.reason, row.attempts) })) };
  }
  const unread = await tx.notificationInbox.count({ where: { ...recipient(access), readAt: null } });
  if (params.has("count")) return { unread };
  const q = (params.get("q") ?? "").trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
  const kind = params.get("kind"), severity = params.get("severity");
  const where = { userId, ...(params.has("unread") && { readAt: null }), event: { workspaceId,
    ...(kind && { kind }), ...(severity && { severity }), ...(q && { OR: ["title", "description"].map((field) => ({ [field]: { contains: q, mode: "insensitive" } })) }) } };
  const take = params.has("recent") ? 5 : pageSize;
  const rows = await tx.notificationInbox.findMany({ where, orderBy: [{ event: { createdAt: "desc" } }, { eventId: "desc" }],
    skip: offset, take: take + 1, include: { event: true } });
  return { unread, more: rows.length > take, items: rows.slice(0, take).map(({ event, readAt }) => ({ ...event, readAt })) };
}

async function preferences(tx: WorkspaceTransaction, access: WorkspaceAccess, data: Record<string, unknown>) {
  const { enabled, email, timezone } = data;
  if (typeof enabled !== "boolean" || typeof email !== "boolean" || typeof timezone !== "string" || timezone.length > 64) throw invalid();
  const [zone] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM pg_timezone_names WHERE name=${timezone} LIMIT 1`;
  if (!zone) throw invalid();
  const quietFrom = data.quietFrom == null ? null : integer(data.quietFrom, 0, 1439);
  const quietTo = data.quietTo == null ? null : integer(data.quietTo, 0, 1439);
  if ((quietFrom === null) !== (quietTo === null) || quietFrom !== null && quietFrom === quietTo) throw invalid();
  const workspaceId = access.id, userId = access.userId;
  const values = { enabled, email, timezone, quietFrom, quietTo, snoozeUntil: until(data.snooze) };
  await tx.notificationPreference.upsert({ where: { workspaceId_userId: { workspaceId, userId } }, create: { ...values, workspaceId, userId }, update: values });
}

async function channel(tx: WorkspaceTransaction, access: WorkspaceAccess, data: Record<string, unknown>) {
  const workspaceId = access.id, ownerId = access.userId, id = optionalId(data.id) ?? randomUUID();
  const existing = data.id ? await tx.alertChannel.findFirst({ where: { workspaceId, id } }) : null;
  if (data.id && (!existing || existing.revision !== data.revision || existing.ownerId !== ownerId)) throw workspaceNotFound();
  if (data.action === "deleteChannel") {
    if (!existing) throw workspaceNotFound();
    await tx.alertChannel.delete({ where: { id } });
    return;
  }
  if (data.action === "test") {
    if (!existing?.enabled) throw invalid();
    const identity = "test:" + id + ":" + Math.floor(Date.now() / 60000);
    const event = await tx.notificationEvent.createManyAndReturn({ data: { identity, workspaceId, kind: "test", severity: "info",
      title: "Delivery test", description: "The workspace Owner requested a test notification." }, skipDuplicates: true });
    if (!event.length) throw jsonResponse({ message: "Wait a minute before testing this destination again." }, 429);
    await tx.alertDelivery.create({ data: { workspaceId, eventId: event[0].id, channelId: id,
      channelRevision: existing.revision, label: existing.name, state: "Pending" } });
    return;
  }
  const kind = channels.find((value) => value === data.kind), name = nameOf(data.name);
  if (!kind || typeof data.enabled !== "boolean" || existing && existing.kind !== kind) throw invalid();
  if (!existing && await tx.alertChannel.count({ where: { workspaceId } }) >= 20) throw invalid();
  const enabled = data.enabled;
  let secret: Prisma.InputJsonValue | undefined;
  if (kind === "email") {
    if (enabled && (!emailDeliveryConfigured() || !(await tx.notificationPreference.findUnique({ where: { workspaceId_userId: { workspaceId, userId: ownerId } } }))?.email)) {
      throw new WorkspaceInputError("Enable email in Personal preferences and configure the Brevo sender first.");
    }
  } else if (typeof data.url === "string" && data.url) {
    destination(workspaceId, kind, data.url);
    const token = data.token || undefined;
    if (token && (kind !== "webhook" || typeof token !== "string" || !/^[\w./+~=-]{1,512}$/.test(token))) throw invalid();
    if (data.confirm !== true) throw invalid();
    secret = encryptEnvironmentSecret(JSON.stringify({ url: data.url, token }), workspaceId, id);
  } else if (!existing || data.token) throw invalid();
  if (enabled && data.confirm !== true) throw new WorkspaceInputError("Confirm the destination is authorized before enabling it.");
  if (existing) await tx.alertChannel.update({ where: { id }, data: { name, enabled, secret, revision: { increment: 1 } } });
  else await tx.alertChannel.create({ data: { id, name, kind, enabled, secret, workspaceId, ownerId } });
}

async function rule(tx: WorkspaceTransaction, access: WorkspaceAccess, data: Record<string, unknown>) {
  const workspaceId = access.id, ownerId = access.userId, id = optionalId(data.id);
  const row = id ? await tx.alertRule.findFirst({ where: { workspaceId, id } }) : null;
  if (id && (!row || row.revision !== data.revision)) throw workspaceNotFound();
  if (row && data.action === "deleteRule") return tx.alertRule.delete({ where: { id: row.id } });
  if (data.action === "duplicate" && row) {
    if (await tx.alertRule.count({ where: { workspaceId } }) >= 50) throw invalid();
    return tx.alertRule.create({ data: { ...row, id: randomUUID(), name: row.name.slice(0, 90) + " copy", ownerId,
      revision: 1, enabled: false, lastEvent: null, lastSent: null, mutedUntil: null } });
  }
  if (data.action !== "rule") throw invalid();
  const projectId = optionalId(data.projectId), resourceId = optionalId(data.resourceId);
  if (projectId && !await tx.project.findFirst({ where: { workspaceId, id: projectId } })) throw workspaceNotFound();
  if (resourceId && (!projectId || !await tx.testSchedule.findFirst({ where: { workspaceId, projectId, id: resourceId } }))) throw workspaceNotFound();
  if (!Array.isArray(data.kinds) || !data.kinds.length || data.kinds.length > 20 || !data.kinds.every((kind) => typeof kind === "string" && Object.hasOwn(alertKinds, kind)) ||
    !Array.isArray(data.channelIds) || data.channelIds.length > 20 || typeof data.enabled !== "boolean" || typeof data.recovery !== "boolean") throw invalid();
  const channelIds = [...new Set(data.channelIds.map(idOf))];
  if (!channelIds.length || await tx.alertChannel.count({ where: { workspaceId, id: { in: channelIds } } }) !== channelIds.length) throw invalid();
  const severity = severities.find((s) => s === data.severity);
  if (!severity) throw invalid();
  const values = { name: nameOf(data.name), workspaceId, ownerId, projectId, resourceId, channelIds, kinds: [...new Set(data.kinds)] as string[],
    severity, enabled: data.enabled, recovery: data.recovery, threshold: integer(data.threshold, 1, 10),
    cooldown: integer(data.cooldown, 0, 1440), mutedUntil: until(data.mute) };
  if (row) return tx.alertRule.update({ where: { id: row.id }, data: { ...values, revision: { increment: 1 } } });
  if (await tx.alertRule.count({ where: { workspaceId } }) >= 50) throw invalid();
  return tx.alertRule.create({ data: values });
}

export async function changeNotifications(tx: WorkspaceTransaction, access: WorkspaceAccess, data: Record<string, unknown>) {
  if (data.action === "preferences") await preferences(tx, access, data);
  else if (data.action === "readAll" || data.action === "read" || data.action === "unread") {
    await tx.notificationInbox.updateMany({ where: { ...recipient(access), ...(data.action !== "readAll" ? { eventId: idOf(data.id) } : { readAt: null }) },
      data: { readAt: data.action === "unread" ? null : new Date() } });
  } else {
    if (access.role !== "OWNER") throw jsonResponse({ message: "Only workspace Owners can manage delivery." }, 403);
    if (data.action === "retry") {
      const delivery = await tx.alertDelivery.findFirst({ where: { id: idOf(data.id), workspaceId: access.id, state: "Failed" } });
      if (!delivery || !safeRetry(delivery.reason, delivery.attempts)) throw invalid();
      await tx.alertDelivery.update({ where: { id: delivery.id }, data: { state: "Pending", dueAt: new Date(), reason: null } });
    } else if (["channel", "deleteChannel", "test"].includes(String(data.action))) await channel(tx, access, data);
    else await rule(tx, access, data);
  }
  return { ok: true };
}
