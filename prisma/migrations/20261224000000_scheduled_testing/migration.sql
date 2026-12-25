-- Add durable schedule definitions, history and a scoped background execution identity.
BEGIN;
CREATE TABLE "TestSchedule" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "actorId" UUID NOT NULL, "name" VARCHAR(100) NOT NULL,
  "targetKind" VARCHAR(12) NOT NULL CHECK ("targetKind" IN ('requests','suites','workflows','baselines')),
  "targetId" UUID NOT NULL, "targetName" VARCHAR(100) NOT NULL, "targetRevision" VARCHAR(120) NOT NULL,
  "environmentId" UUID, "environmentName" VARCHAR(100), "environmentRevision" VARCHAR(32),
  "cadence" VARCHAR(8) NOT NULL CHECK ("cadence" IN ('interval','cron')), "intervalMinutes" INT,
  "cron" VARCHAR(120), "timezone" VARCHAR(80) NOT NULL, "startsAt" TIMESTAMPTZ(3), "endsAt" TIMESTAMPTZ(3),
  "anchor" TIMESTAMPTZ(3) NOT NULL, "paused" BOOLEAN NOT NULL DEFAULT false, "allowWrites" BOOLEAN NOT NULL DEFAULT false,
  "missedPolicy" VARCHAR(8) NOT NULL CHECK ("missedPolicy" IN ('skip','latest')),
  "retries" INT NOT NULL DEFAULT 0 CHECK ("retries" BETWEEN 0 AND 2),
  "nextRunAt" TIMESTAMPTZ(3), "retryAt" TIMESTAMPTZ(3), "retryFor" TIMESTAMPTZ(3),
  "retryAttempt" INT NOT NULL DEFAULT 0, "revision" INT NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "TestSchedule_workspaceId_projectId_name_idx" ON "TestSchedule" ("workspaceId", "projectId", "name");
CREATE INDEX "TestSchedule_paused_nextRunAt_idx" ON "TestSchedule" ("paused", "nextRunAt");
CREATE INDEX "TestSchedule_paused_retryAt_idx" ON "TestSchedule" ("paused", "retryAt");
CREATE TABLE "ScheduleRun" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "scheduleId" UUID NOT NULL, "scheduleName" VARCHAR(100) NOT NULL, "scheduleRevision" INT NOT NULL,
  "targetRevision" VARCHAR(120) NOT NULL, "environmentName" VARCHAR(100), "intendedAt" TIMESTAMPTZ(3) NOT NULL,
  "trigger" VARCHAR(8) NOT NULL, "attempt" INT NOT NULL, "state" VARCHAR(10) NOT NULL,
  "message" VARCHAR(250), "historyId" UUID, "startedAt" TIMESTAMPTZ(3), "finishedAt" TIMESTAMPTZ(3),
  CONSTRAINT "ScheduleRun_occurrence_key" UNIQUE ("scheduleId", "intendedAt", "trigger", "attempt")
);
CREATE INDEX "ScheduleRun_workspaceId_scheduleId_intendedAt_idx" ON "ScheduleRun" ("workspaceId", "scheduleId", "intendedAt");
CREATE INDEX "ScheduleRun_scheduleId_state_idx" ON "ScheduleRun" ("scheduleId", "state");
ALTER TABLE "CiJob" ALTER COLUMN "credentialId" DROP NOT NULL;

CREATE TABLE "GoogleLinkEvent" (
  "id" UUID PRIMARY KEY, "userId" UUID NOT NULL, "method" VARCHAR(12) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "GoogleLinkEvent_userId_createdAt_idx" ON "GoogleLinkEvent" ("userId", "createdAt");

CREATE FUNCTION studio_schedule_authorized(job UUID, actor UUID, tenant UUID, project UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM "ScheduleRun" o
    JOIN "CiJob" j ON j."id" = o."id" AND j."source" = 'SCHEDULED' AND j."workspaceId" = tenant AND j."projectId" = o."projectId"
    JOIN "TestSchedule" s ON s."id" = o."scheduleId" AND s."revision" = o."scheduleRevision"
    JOIN "Project" p ON p."id" = s."projectId" AND p."workspaceId" = tenant
    JOIN "Workspace" w ON w."id" = tenant
    JOIN "WorkspaceMember" m ON m."workspaceId" = tenant AND m."userId" = actor
    JOIN "User" u ON u."id" = actor
    WHERE o."id" = job AND o."workspaceId" = tenant AND o."projectId" = s."projectId"
      AND s."actorId" = actor AND s."workspaceId" = tenant AND (project IS NULL OR p."id" = project)
      AND j."state" = 'RUNNING' AND j."leaseUntil" > statement_timestamp() AND NOT j."cancelRequested"
      AND (NOT s."paused" OR o."trigger" = 'manual')
      AND m."role" IN ('OWNER','EDITOR') AND (NOT s."allowWrites" OR m."role" = 'OWNER')
      AND (w."type" <> 'PERSONAL' OR (actor = tenant AND m."role" = 'OWNER'))
      AND u."emailVerifiedAt" IS NOT NULL AND (u."passwordHash" IS NOT NULL OR u."googleSubject" IS NOT NULL)
      AND CASE s."targetKind"
        WHEN 'requests' THEN EXISTS (SELECT 1 FROM "SavedRequest" r WHERE r."id" = s."targetId" AND r."projectId" = p."id")
        WHEN 'suites' THEN EXISTS (SELECT 1 FROM "TestSuite" t WHERE t."id" = s."targetId" AND t."projectId" = p."id")
        WHEN 'workflows' THEN EXISTS (SELECT 1 FROM "Workflow" f WHERE f."id" = s."targetId" AND f."projectId" = p."id")
        WHEN 'baselines' THEN EXISTS (SELECT 1 FROM "RegressionBaseline" b JOIN "SavedRequest" r ON r."id" = b."requestId"
          WHERE b."id" = s."targetId" AND r."projectId" = p."id")
        ELSE false END
      AND (s."environmentId" IS NULL OR EXISTS (SELECT 1 FROM "Environment" e WHERE e."id" = s."environmentId" AND e."projectId" = p."id"))
  ) AND NOT EXISTS (
    SELECT 1 FROM "OutboundSuspension" d WHERE (d."scope", d."subject") IN
      (('global', '*'), ('account', actor::text), ('workspace', tenant::text))
  )
$$;

CREATE OR REPLACE FUNCTION studio_outbound_authorized(actor UUID, tenant UUID, session UUID, project UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SET search_path = pg_catalog, public AS $$
  SELECT studio_schedule_authorized(session, actor, tenant, project) OR studio_ci_authorized(session, actor, tenant, project, true) OR (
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
