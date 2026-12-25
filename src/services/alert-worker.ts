/** Purpose: Claims and delivers authorized notification jobs using the existing execution worker. */

import "server-only";
import { randomUUID } from "node:crypto";
import type { AlertDelivery, NotificationEvent } from "@/generated/prisma/client";
import { workspaceDb } from "@/lib/db";
import { sendTransactionalEmail } from "@/lib/email/brevo";
import { decryptEnvironmentSecret, type EncryptedSecret } from "@/lib/security/environment-secrets";
import { postWebhook } from "@/lib/security/outbound-transport";
import { destination, retryDelay } from "./alert-destination";

export async function sweepAlerts(scope?: string) {
  const db = workspaceDb();
  const days = Number(process.env.STUDIO_NOTIFICATION_RETENTION_DAYS ?? 90);
  const retention = Number.isInteger(days) && days >= 7 && days <= 365 ? days : 90;
  await db.$executeRaw`
    DELETE FROM "NotificationEvent" WHERE id IN (SELECT id FROM "NotificationEvent"
      WHERE "createdAt"<now()-make_interval(days=>${retention}::int) AND (${scope ?? null}::uuid IS NULL OR "workspaceId"=${scope ?? null}::uuid)
      ORDER BY "createdAt" LIMIT 500)
  `;
}

async function claim(scope?: string) {
  const db = workspaceDb();
  const tenant = scope ?? null;
  // Once a send has started, a lost lease cannot establish whether the recipient received it.
  await db.$executeRaw`
    UPDATE "AlertDelivery" SET state='Failed',reason='Delivery outcome unknown after worker interruption.',token=NULL,"leaseUntil"=NULL
    WHERE state='Sending' AND "leaseUntil"<=now() AND (${tenant}::uuid IS NULL OR "workspaceId"=${tenant}::uuid)
  `;
  return db.$transaction(async (tx) => {
    const [job] = await tx.$queryRaw<AlertDelivery[]>`
      SELECT d.* FROM "AlertDelivery" d WHERE state='Pending' AND "dueAt"<=now()
        AND (${tenant}::uuid IS NULL OR "workspaceId"=${tenant}::uuid)
      ORDER BY (SELECT max(p."dueAt") FROM "AlertDelivery" p WHERE p."workspaceId"=d."workspaceId"
        AND p."dueAt">now()-interval '1 minute' AND p.attempts>0) NULLS FIRST, d."dueAt",d.id
      LIMIT 1 FOR UPDATE OF d SKIP LOCKED
    `;
    if (!job) return;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(742604,1)::text`;
    const [rate] = await tx.$queryRaw<{ allowed: boolean }[]>`
      SELECT studio_outbound_debit(floor(extract(epoch FROM clock_timestamp())/60)::bigint,
        ARRAY['alerts:global',${"alerts:workspace:" + job.workspaceId}]::text[],ARRAY[120,12]::int[]) AS allowed
    `;
    if (!rate.allowed) {
      await tx.alertDelivery.update({ where: { id: job.id }, data: { dueAt: new Date(Date.now() + 60_000) } });
      return;
    }
    return tx.alertDelivery.update({ where: { id: job.id }, data: { state: "Sending", token: randomUUID(),
      attempts: { increment: 1 }, dueAt: new Date(), leaseUntil: new Date(Date.now() + 35_000), reason: null }, include: { event: true } });
  });
}

async function authorized(job: AlertDelivery) {
  const [row] = await workspaceDb().$queryRaw<{ kind: string; email: string; secret: EncryptedSecret | null }[]>`
    SELECT c.kind,u.email,c.secret FROM "AlertDelivery" d JOIN "AlertChannel" c ON c.id=d."channelId"
      AND c.revision=d."channelRevision" AND c."workspaceId"=d."workspaceId" AND c.enabled
    JOIN "NotificationEvent" e ON e.id=d."eventId" AND e."workspaceId"=d."workspaceId"
    JOIN "WorkspaceMember" m ON m."workspaceId"=d."workspaceId" AND m."userId"=c."ownerId" AND m.role='OWNER'
    JOIN "User" u ON u.id=m."userId" AND u."emailVerifiedAt" IS NOT NULL
    LEFT JOIN "NotificationPreference" p ON p."workspaceId"=m."workspaceId" AND p."userId"=m."userId"
    WHERE d.id=${job.id}::uuid AND d.token=${job.token}::uuid AND d.state='Sending' AND d."leaseUntil">now()
      AND (c.kind<>'email' OR p.email IS TRUE) AND studio_alert_allowed(p,e.severity,now())
      AND (e."projectId" IS NULL OR EXISTS(SELECT 1 FROM "Project" WHERE id=e."projectId" AND "workspaceId"=d."workspaceId"))
      AND NOT EXISTS(SELECT 1 FROM "OutboundSuspension" WHERE (scope,subject) IN
        (('global','*'),('workspace',d."workspaceId"::text),('account',c."ownerId"::text)))
      AND NOT EXISTS(SELECT 1 FROM "HealthMonitor" WHERE id=e."resourceId" AND ("archivedAt" IS NOT NULL OR
        ("maintenanceFrom"<=now() AND "maintenanceTo">now())))
      AND (d."ruleId" IS NULL AND e.kind='test' OR EXISTS (
        SELECT 1 FROM "AlertRule" r JOIN "WorkspaceMember" owner ON owner."workspaceId"=r."workspaceId" AND owner."userId"=r."ownerId" AND owner.role='OWNER'
        WHERE r.id=d."ruleId" AND r."workspaceId"=d."workspaceId" AND r.revision=d."ruleRevision" AND r.enabled
          AND (r."mutedUntil" IS NULL OR r."mutedUntil"<=now()) AND c.id=ANY(r."channelIds")
          AND (r."resourceId" IS NULL OR EXISTS (SELECT 1 FROM "TestSchedule" WHERE id=r."resourceId" AND "projectId"=r."projectId" AND "workspaceId"=d."workspaceId"))))
  `;
  return row;
}

function message(event: NotificationEvent) {
  const text = "API Testing Studio · " + event.severity + " · " + event.kind + " · " + event.description;
  const origin = process.env.STUDIO_ORIGIN?.trim();
  const link = origin && /^https:\/\/[\w.-]+(?::\d+)?$/.test(origin)
    ? origin + "/?" + new URLSearchParams({ workspace: event.workspaceId, ...(event.projectId && { project: event.projectId }),
      view: event.historyId ? "history" : "notifications", ...(event.historyId && { run: event.historyId }) }) : "";
  return { text: link ? text + "\n" + link : text, link };
}

async function send(job: AlertDelivery & { event: NotificationEvent }, signal: AbortSignal) {
  const target = await authorized(job);
  if (!target || signal.aborted) return { state: "Suppressed", reason: "Authorization, preferences or destination changed." };
  const { text, link } = message(job.event);
  if (target.kind === "email") {
    const sent = await sendTransactionalEmail({ email: target.email, name: "Studio member" }, {
      subject: "API Testing Studio · " + job.event.kind, textContent: text, htmlContent: "<p>" + text.replaceAll("&", "&amp;").replaceAll("<", "&lt;") + "</p>",
    });
    return sent ? { state: "Sent" } : { state: "Failed", reason: "Email submission unconfirmed. Check Brevo before resending." };
  }
  const secret = JSON.parse(decryptEnvironmentSecret(target.secret!, job.workspaceId, job.channelId)) as { url: string; token?: string };
  const { config, url } = destination(job.workspaceId, target.kind, secret.url);
  const payload = target.kind === "slack" ? { text } : target.kind === "discord" ? { content: text, allowed_mentions: { parse: [] } }
    : { id: job.eventId, event: job.event.kind, severity: job.event.severity, description: job.event.description,
      timestamp: job.event.createdAt, workspace: job.workspaceId, project: job.event.projectId, resource: job.event.resourceId, link };
  const status = await postWebhook(config, url, JSON.stringify(payload), secret.token,
    AbortSignal.any([signal, AbortSignal.timeout(10_000)]), async () => Boolean(await authorized(job)));
  if (status === null) return { state: "Suppressed", reason: "Authorization changed before delivery." };
  if (status >= 200 && status < 300) return { state: "Sent" };
  if (status === 429 && job.attempts < 4) return { state: "Pending", reason: "Rate limited. Retry scheduled.", dueAt: new Date(Date.now() + retryDelay(job.attempts) * 1000) };
  return { state: "Failed", reason: "Destination returned HTTP " + status + "." };
}

export async function deliverAlert(scope: string | undefined, signal: AbortSignal) {
  if (signal.aborted) return false;
  const job = await claim(scope);
  if (!job) return false;
  const result = await send(job, signal).catch(() => ({ state: "Failed", reason: "Delivery unconfirmed. Check the destination before resending." }));
  await workspaceDb().alertDelivery.updateMany({ where: { id: job.id, token: job.token, state: "Sending" },
    data: { ...result, token: null, leaseUntil: null } });
  return true;
}
