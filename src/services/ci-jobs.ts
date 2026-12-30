/** Purpose: Validates CLI submissions and coordinates the bounded PostgreSQL execution queue. */

import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import type { CiJob } from "@/generated/prisma/client";
import { idOf, object } from "@/features/workspace/workspace-data";
import { workspaceDb } from "@/lib/db";
import { jsonResponse } from "@/lib/http";
import { encryptEnvironmentSecret, environmentSecretStorageAvailable } from "@/lib/security/environment-secrets";
import { externalConfiguration, workspacePermitted } from "@/lib/security/outbound-config";
import { getAutomation, storedJson } from "./automation.service";
import { checkCiCredential, type CiIdentity } from "./ci-credentials";
import { authorizedDevice } from "./local-agents";
import { workspaceNotFound, type WorkspaceTransaction } from "./workspace-access";
import type { MonitorExecution } from "./monitor-target";

export const ciKinds = ["suites", "workflows", "baselines"] as const;
type CiKind = typeof ciKinds[number];
export type JobInput = {
  kind: CiKind | "requests"; definitionId: string; name: string; revision: string; caseId?: string; requestId?: string | null;
  definition: unknown; environment?: { id: string; name: string; revision: string };
  monitor?: MonitorExecution;
  contracts?: boolean;
  localDeviceId?: string;
  overrides: Record<string, string | number | boolean>;
};
const metadataFields = ["repository", "branch", "commit", "runId", "attempt"] as const;
export const executionQueueLock = 742602;
export const queueExpiry = 10 * 60_000;
const scope = (token: CiIdentity) => ({ workspaceId: token.workspaceId, projectId: token.projectId });
const version = (row: { updatedAt: Date }) => row.updatedAt.toISOString();
const rowSelect = { id: true, name: true, updatedAt: true } as const;
const jobSelect = { id: true, workspaceId: true, projectId: true, state: true, progress: true, source: true, metadata: true,
  result: true, historyId: true, createdAt: true, startedAt: true, finishedAt: true } as const;

export function ciRuntime() {
  const config = externalConfiguration();
  return config?.control === "postgres" && environmentSecretStorageAvailable() ? config : undefined;
}

export async function ciReady(workspaceId: string) {
  const config = ciRuntime();
  if (!config || !workspacePermitted(config, workspaceId)) return false;
  return Boolean(await workspaceDb().ciWorker.findFirst({
    where: { readyUntil: { gt: new Date() }, OR: [{ workspaceId: null }, { workspaceId }] }, select: { id: true },
  }));
}

export async function discoverCi(token: Pick<CiIdentity, "workspaceId" | "projectId">, db: WorkspaceTransaction = workspaceDb()) {
  const project = await db.project.findFirst({ where: { id: token.projectId, workspaceId: token.workspaceId },
    select: { id: true, name: true, workspace: { select: { id: true, name: true } } } });
  if (!project) throw workspaceNotFound();
  const options = { select: rowSelect, orderBy: { name: "asc" as const }, take: 200 };
  const [environments, suites, workflows, baselines] = await Promise.all([
    db.environment.findMany({ ...options, where: { projectId: project.id } }),
    db.testSuite.findMany({ ...options, where: { projectId: project.id } }),
    db.workflow.findMany({ ...options, where: { projectId: project.id } }),
    db.regressionBaseline.findMany({ ...options, where: { request: { projectId: project.id } } }),
  ]);
  return { workspace: project.workspace, project: { id: project.id, name: project.name }, environments, suites, workflows, baselines };
}

function overridesOf(value: unknown): JobInput["overrides"] {
  if (value === undefined) return {};
  const entries = Object.entries(object(value));
  if (entries.length > 30 || entries.some(([key, val]) => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key)
    || ["__proto__", "constructor", "prototype"].includes(key)
    || !(typeof val === "boolean" || typeof val === "number" && Number.isFinite(val) || typeof val === "string" && val.length <= 4096))) {
    throw jsonResponse({ message: "Use up to 30 named text, number or boolean runtime overrides." }, 400);
  }
  return Object.fromEntries(entries) as JobInput["overrides"];
}

export async function submitCi(token: CiIdentity, key: string, value: unknown) {
  const body = object(value);
  const definitionId = idOf(body.id);
  const kind = ciKinds.find((item) => item === body.kind);
  const caseId = typeof body.caseId === "string" && body.caseId.length <= 120 ? body.caseId : undefined;
  if (!kind || (body.caseId !== undefined && (!caseId || kind !== "suites"))) throw jsonResponse({ message: "Select a supported saved definition." }, 400);
  if (body.projectId !== undefined && idOf(body.projectId) !== token.projectId) throw workspaceNotFound();
  const environmentId = body.environmentId === undefined ? undefined : idOf(body.environmentId);
  const overrides = overridesOf(body.overrides);
  if (Object.keys(overrides).length && !environmentId) throw jsonResponse({ message: "Select an environment to apply runtime overrides." }, 400);
  const metadataInput = body.metadata === undefined ? {} : object(body.metadata);
  const metadata = Object.fromEntries(metadataFields.flatMap((field) => {
    const raw = metadataInput[field];
    return typeof raw === "string" && /^[\w./:@-]{1,200}$/.test(raw) ? [[field, raw]] : [];
  }));
  const source = body.source === "GITHUB" ? "GITHUB" : "CLI";
  const localDeviceId = body.localDeviceId === undefined ? undefined : idOf(body.localDeviceId);
  if (localDeviceId && !token.ownerId) throw jsonResponse({ message: "Use a personal project credential for a Local Agent." }, 403);
  const config = ciRuntime();
  if (!config || !workspacePermitted(config, token.workspaceId)) throw jsonResponse({ message: "Hosted execution is unavailable in this workspace." }, 503);
  const inputDigest = createHmac("sha256", process.env.STUDIO_ENVIRONMENT_KEY!).update(JSON.stringify(
    [definitionId, kind, caseId, environmentId, body.revision, Object.entries(overrides).sort(), source, metadata, ...(localDeviceId ? [localDeviceId] : []), ...(body.contracts === true ? [true] : [])])).digest("hex");
  const credentialId = token.id;
  const idempotencyKey = idOf(key);
  return workspaceDb().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${executionQueueLock}::int, 1)::text`;
    await checkCiCredential(tx, token, true);
    const existing = await tx.ciJob.findUnique({ where: { credentialId_idempotencyKey: { credentialId, idempotencyKey } },
      select: { ...jobSelect, inputDigest: true } });
    if (existing) {
      if (existing.inputDigest !== inputDigest) throw jsonResponse({ message: "This submission key was already used for different inputs." }, 409);
      const { inputDigest: previousDigest, ...job } = existing;
      void previousDigest;
      return job;
    }
    if (localDeviceId) await authorizedDevice(tx, { ...scope(token), userId: token.ownerId!, deviceId: localDeviceId, kind, source }, false);
    const live = await tx.ciWorker.findFirst({ where: { readyUntil: { gt: new Date() }, OR: [{ workspaceId: null }, { workspaceId: token.workspaceId }] }, select: { id: true } });
    if (!live) throw jsonResponse({ message: "No execution worker is ready. Try again when a worker is online." }, 503);
    const queued = { state: "QUEUED", expiresAt: { gt: new Date() } };
    if (await tx.ciJob.count({ where: { ...queued, workspaceId: token.workspaceId } }) >= 20 ||
        await tx.ciJob.count({ where: queued }) >= 500) throw jsonResponse({ message: "The execution queue is full. Try again shortly." }, 429);
    // Enqueue quotas are independent of outbound hops and apply before reading large definitions.
    const [rate] = await tx.$queryRaw<{ allowed: boolean }[]>`
      SELECT studio_outbound_debit(floor(extract(epoch FROM clock_timestamp())/60)::bigint,
        ARRAY['ci:enqueue:global', ${"ci:enqueue:workspace:" + token.workspaceId}, ${"ci:enqueue:credential:" + credentialId}]::text[],
        ARRAY[600,60,30]::int[]) AS allowed
    `;
    if (!rate?.allowed) throw jsonResponse({ message: "The submission rate limit was reached." }, 429, { "Retry-After": "60" });
    const env = environmentId ? await tx.environment.findFirst({ where: { id: environmentId, projectId: token.projectId }, select: rowSelect }) : null;
    if (environmentId && !env) throw workspaceNotFound();
    let payload: Omit<JobInput, "environment" | "overrides">;
    if (kind === "baselines") {
      const baseline = await tx.regressionBaseline.findFirst({ where: { id: definitionId, request: { projectId: token.projectId } },
        select: { ...rowSelect, snapshot: true, options: true, fingerprint: true, requestId: true, request: true } });
      if (!baseline) throw workspaceNotFound();
      payload = { kind, definitionId, name: baseline.name, revision: version(baseline), requestId: baseline.requestId, definition: baseline };
    } else {
      const item = await getAutomation(tx, token.workspaceId, token.projectId, kind, definitionId, false);
      payload = { kind, definitionId, name: item.name, revision: item.revision, caseId, definition: item.definition,
        requestId: "requestId" in item.definition ? item.definition.requestId : null };
    }
    if (body.revision !== undefined && payload.revision !== body.revision) throw jsonResponse({ message: "The saved definition changed. Refresh the catalog." }, 409);
    const id = randomUUID();
    const input: JobInput = { ...payload, localDeviceId, ...(env && { environment: { id: env.id, name: env.name, revision: version(env) } }), overrides,
      ...(body.contracts === true && { contracts: true }) };
    const serialized = JSON.stringify(input);
    if (Buffer.byteLength(serialized) > 1024 * 1024) throw jsonResponse({ message: "The saved definition exceeds the job input limit." }, 413);
    const sealed = encryptEnvironmentSecret(serialized, id, credentialId);
    return tx.ciJob.create({ data: { ...scope(token), id, credentialId, idempotencyKey,
      inputDigest, source, metadata: storedJson(metadata), input: storedJson(sealed), expiresAt: new Date(Date.now() + queueExpiry) }, select: jobSelect });
  });
}

export async function readCiJob(token: CiIdentity, id: string) {
  const row = await workspaceDb().ciJob.findFirst({ where: { ...scope(token), credentialId: token.id, id }, select: jobSelect });
  if (!row) throw workspaceNotFound();
  return row;
}

export async function cancelCiJob(token: CiIdentity, id: string) {
  return workspaceDb().$transaction(async (tx) => {
    await checkCiCredential(tx, token, true);
    const match = { ...scope(token), credentialId: token.id, id };
    await tx.ciJob.updateMany({ where: { ...match, state: "QUEUED" }, data: { cancelRequested: true, state: "CANCELLED", input: {}, finishedAt: new Date() } });
    await tx.ciJob.updateMany({ where: { ...match, state: "RUNNING" }, data: { cancelRequested: true } });
    const row = await tx.ciJob.findFirst({ where: match, select: jobSelect });
    if (!row) throw workspaceNotFound();
    return row;
  });
}

export async function claimCiJob(workspaceId?: string) {
  const token = randomUUID();
  const [job] = await workspaceDb().$queryRaw<CiJob[]>`
    WITH recent AS (
      SELECT "workspaceId", max("startedAt") AS last_start FROM "CiJob"
      WHERE "startedAt" > now() - interval '10 minutes'
        AND (${workspaceId ?? null}::uuid IS NULL OR "workspaceId" = ${workspaceId ?? null}::uuid)
      GROUP BY "workspaceId"
    ), selection AS (
      SELECT j.id FROM "CiJob" j LEFT JOIN recent r ON r."workspaceId"=j."workspaceId" WHERE j.state = 'QUEUED' AND j."expiresAt" > now()
        AND (j."leaseUntil" IS NULL OR j."leaseUntil" <= now())
        AND (${workspaceId ?? null}::uuid IS NULL OR j."workspaceId" = ${workspaceId ?? null}::uuid)
      ORDER BY r.last_start
        NULLS FIRST, j."createdAt", j.id
      LIMIT 1 FOR UPDATE OF j SKIP LOCKED
    )
    UPDATE "CiJob" j SET state='RUNNING', "leaseToken"=${token}::uuid, "leaseUntil"=now()+interval '20 seconds', "startedAt"=now()
    FROM selection WHERE j.id=selection.id RETURNING j.*
  `;
  return job;
}

export async function sweepCiJobs(days: number, workspaceId?: string) {
  await workspaceDb().$executeRaw`
    UPDATE "CiJob" SET state = CASE WHEN "cancelRequested" THEN 'CANCELLED' ELSE 'ERROR' END, "finishedAt" = now(),
      "input" = '{}'::jsonb, "result" = jsonb_build_object('message', CASE WHEN state='QUEUED' THEN 'Execution expired in the queue.'
        ELSE 'The execution worker stopped. Its outcome is uncertain. Review the target before rerunning.' END)
    WHERE id IN (SELECT id FROM "CiJob" WHERE
      ((state='QUEUED' AND "expiresAt"<=now()) OR (state='RUNNING' AND "leaseUntil"<=now()))
      AND (${workspaceId ?? null}::uuid IS NULL OR "workspaceId" = ${workspaceId ?? null}::uuid)
      LIMIT 250 FOR UPDATE SKIP LOCKED)
  `;
  await workspaceDb().$executeRaw`
    DELETE FROM "CiJob" WHERE id IN (SELECT id FROM "CiJob" WHERE "finishedAt" < now() - make_interval(days => ${days}::int)
      AND (${workspaceId ?? null}::uuid IS NULL OR "workspaceId" = ${workspaceId ?? null}::uuid) LIMIT 250)
  `;
  await workspaceDb().ciWorker.deleteMany({ where: { workspaceId, readyUntil: { lt: new Date(Date.now() - 60_000) } } });
}
