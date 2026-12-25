-- Add scoped credentials and a durable queue while preserving existing execution evidence.
BEGIN;
CREATE TABLE "CiCredential" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL, "projectId" UUID NOT NULL, "ownerId" UUID,
  "createdBy" UUID NOT NULL, "name" VARCHAR(100) NOT NULL, "prefix" VARCHAR(16) NOT NULL,
  "hash" VARCHAR(64) NOT NULL UNIQUE, "permission" VARCHAR(8) NOT NULL CHECK ("permission" IN ('READ','EXECUTE')),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "lastUsedAt" TIMESTAMPTZ(3), "revokedAt" TIMESTAMPTZ(3)
);
CREATE INDEX "CiCredential_workspaceId_projectId_idx" ON "CiCredential" ("workspaceId","projectId");
CREATE TABLE "CiCredentialEvent" (
  "id" BIGSERIAL PRIMARY KEY, "credentialId" UUID NOT NULL, "workspaceId" UUID NOT NULL, "actorId" UUID,
  "action" VARCHAR(12) NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CiCredentialEvent_credentialId_createdAt_idx" ON "CiCredentialEvent" ("credentialId","createdAt");
CREATE TABLE "CiJob" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL, "projectId" UUID NOT NULL, "credentialId" UUID NOT NULL,
  "idempotencyKey" UUID NOT NULL, "inputDigest" VARCHAR(64) NOT NULL, "source" VARCHAR(12) NOT NULL,
  "metadata" JSONB, "input" JSONB NOT NULL, "result" JSONB, "historyId" UUID,
  "state" VARCHAR(10) NOT NULL DEFAULT 'QUEUED' CHECK ("state" IN ('QUEUED','RUNNING','PASSED','FAILED','ERROR','CANCELLED')),
  "progress" INTEGER NOT NULL DEFAULT 0, "cancelRequested" BOOLEAN NOT NULL DEFAULT false, "leaseToken" UUID,
  "leaseUntil" TIMESTAMPTZ(3), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL, "startedAt" TIMESTAMPTZ(3), "finishedAt" TIMESTAMPTZ(3),
  UNIQUE ("credentialId","idempotencyKey")
);
CREATE INDEX "CiJob_state_createdAt_idx" ON "CiJob" ("state","createdAt");
CREATE INDEX "CiJob_workspaceId_projectId_createdAt_idx" ON "CiJob" ("workspaceId","projectId","createdAt");
CREATE INDEX "CiJob_finishedAt_idx" ON "CiJob" ("finishedAt");
CREATE TABLE "CiWorker" ("id" UUID PRIMARY KEY, "readyUntil" TIMESTAMPTZ(3) NOT NULL);
ALTER TABLE "TestRun" ADD COLUMN "source" VARCHAR(12) NOT NULL DEFAULT 'WEB', ADD COLUMN "ciMetadata" JSONB;

CREATE FUNCTION studio_ci_authorized(credential UUID, actor UUID, tenant UUID, project UUID, executes BOOLEAN)
RETURNS BOOLEAN LANGUAGE SQL STABLE SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM "CiCredential" c
    JOIN "Project" p ON p."id" = c."projectId" AND p."workspaceId" = c."workspaceId"
    JOIN "Workspace" w ON w."id" = c."workspaceId"
    WHERE c."id" = credential AND c."workspaceId" = tenant AND coalesce(c."ownerId", tenant) = actor
      AND (project IS NULL OR p."id" = project) AND c."revokedAt" IS NULL AND c."expiresAt" > statement_timestamp()
      AND (NOT executes OR c."permission" = 'EXECUTE')
      AND ((c."ownerId" IS NULL AND w."type" = 'TEAM') OR EXISTS (
        SELECT 1 FROM "WorkspaceMember" m JOIN "User" u ON u."id" = m."userId"
        WHERE m."userId" = c."ownerId" AND m."workspaceId" = tenant AND u."emailVerifiedAt" IS NOT NULL
          AND (u."passwordHash" IS NOT NULL OR u."googleSubject" IS NOT NULL)
          AND (NOT executes OR m."role" IN ('OWNER','EDITOR'))
          AND (w."type" <> 'PERSONAL' OR (actor = tenant AND m."role" = 'OWNER'))
      ))
  ) AND NOT EXISTS (
    SELECT 1 FROM "OutboundSuspension" d WHERE (d."scope", d."subject") IN
      (('global', '*'), ('account', actor::text), ('workspace', tenant::text))
  )
$$;

CREATE OR REPLACE FUNCTION studio_outbound_authorized(actor UUID, tenant UUID, session UUID, project UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SET search_path = pg_catalog, public AS $$
  SELECT studio_ci_authorized(session, actor, tenant, project, true) OR (
    EXISTS (
      SELECT 1 FROM "WorkspaceMember" m
      JOIN "Workspace" w ON w."id" = m."workspaceId"
      JOIN "User" u ON u."id" = m."userId"
      JOIN "Session" s ON s."userId" = m."userId" AND s."id" = session
      WHERE m."userId" = actor AND m."workspaceId" = tenant AND m."role" IN ('OWNER', 'EDITOR')
        AND (w."type" <> 'PERSONAL' OR (actor = tenant AND m."role" = 'OWNER'))
        AND u."emailVerifiedAt" IS NOT NULL AND s."expiresAt" > statement_timestamp()
        AND (u."passwordHash" IS NOT NULL OR u."googleSubject" IS NOT NULL)
        AND (project IS NULL OR EXISTS (SELECT 1 FROM "Project" p WHERE p."id" = project AND p."workspaceId" = tenant))
    ) AND NOT EXISTS (
      SELECT 1 FROM "OutboundSuspension" d WHERE (d."scope", d."subject") IN
        (('global', '*'), ('account', actor::text), ('workspace', tenant::text))
    )
  )
$$;
COMMIT;
