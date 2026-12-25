-- Reuse durable schedule occurrences for health checks and retain independent incident and metric history.
BEGIN;
ALTER TABLE "TestSchedule" ADD COLUMN "purpose" VARCHAR(10) NOT NULL DEFAULT 'TESTING' CHECK ("purpose" IN ('TESTING', 'MONITOR'));
ALTER TABLE "ScheduleRun" ADD COLUMN "purpose" VARCHAR(10) NOT NULL DEFAULT 'TESTING',
  ADD COLUMN "healthOutcome" VARCHAR(12), ADD COLUMN "healthState" VARCHAR(12), ADD COLUMN "httpStatus" INT,
  ADD COLUMN "responseMs" DOUBLE PRECISION, ADD COLUMN "certificateExpiresAt" TIMESTAMPTZ(3);
CREATE INDEX "ScheduleRun_purpose_finishedAt_idx" ON "ScheduleRun" ("purpose", "finishedAt");

CREATE TABLE "HealthMonitor" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "endpoint" VARCHAR(1024) NOT NULL, "standalone" JSONB, "checks" JSONB NOT NULL, "timeoutMs" INT NOT NULL,
  "latencyMs" INT, "failureLimit" INT NOT NULL, "recoveryLimit" INT NOT NULL,
  "maintenanceFrom" TIMESTAMPTZ(3), "maintenanceTo" TIMESTAMPTZ(3), "archivedAt" TIMESTAMPTZ(3),
  "state" VARCHAR(12) NOT NULL DEFAULT 'UNKNOWN', "failures" INT NOT NULL DEFAULT 0, "recoveries" INT NOT NULL DEFAULT 0,
  "lastObservedAt" TIMESTAMPTZ(3), "firstFailureAt" TIMESTAMPTZ(3), "certificateExpiresAt" TIMESTAMPTZ(3)
);
CREATE INDEX "HealthMonitor_workspaceId_projectId_archivedAt_idx" ON "HealthMonitor" ("workspaceId", "projectId", "archivedAt");
CREATE TABLE "HealthIncident" (
  "id" UUID PRIMARY KEY, "monitorId" UUID NOT NULL REFERENCES "HealthMonitor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "openedAt" TIMESTAMPTZ(3) NOT NULL, "firstFailureAt" TIMESTAMPTZ(3) NOT NULL, "resolvedAt" TIMESTAMPTZ(3),
  "reason" VARCHAR(250) NOT NULL, "resolution" VARCHAR(30), "openingCheckId" UUID NOT NULL, "closingCheckId" UUID
);
CREATE INDEX "HealthIncident_monitorId_openedAt_idx" ON "HealthIncident" ("monitorId", "openedAt");
CREATE INDEX "HealthIncident_resolvedAt_idx" ON "HealthIncident" ("resolvedAt");
CREATE UNIQUE INDEX "HealthIncident_open_monitor_key" ON "HealthIncident" ("monitorId") WHERE "resolvedAt" IS NULL;
CREATE TABLE "HealthEvent" (
  "id" BIGSERIAL PRIMARY KEY, "incidentId" UUID NOT NULL REFERENCES "HealthIncident"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind" VARCHAR(12) NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "HealthEvent_incidentId_kind_key" ON "HealthEvent" ("incidentId", "kind");
CREATE INDEX "HealthEvent_createdAt_id_idx" ON "HealthEvent" ("createdAt", "id");
CREATE TABLE "HealthDaily" (
  "monitorId" UUID NOT NULL REFERENCES "HealthMonitor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "day" DATE NOT NULL, "successes" INT NOT NULL DEFAULT 0, "failures" INT NOT NULL DEFAULT 0, "unknown" INT NOT NULL DEFAULT 0,
  "maintenance" INT NOT NULL DEFAULT 0, "samples" INT NOT NULL DEFAULT 0, "totalMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "minMs" DOUBLE PRECISION, "maxMs" DOUBLE PRECISION, PRIMARY KEY ("monitorId", "day")
);
CREATE INDEX "HealthDaily_day_idx" ON "HealthDaily" ("day");

CREATE OR REPLACE FUNCTION studio_schedule_authorized(job UUID, actor UUID, tenant UUID, project UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM "ScheduleRun" o
    JOIN "CiJob" j ON j."id" = o."id" AND j."workspaceId" = tenant AND j."projectId" = o."projectId"
    JOIN "TestSchedule" s ON s."id" = o."scheduleId" AND s."revision" = o."scheduleRevision" AND s."purpose" = o."purpose"
    LEFT JOIN "HealthMonitor" h ON s."purpose" = 'MONITOR' AND h."id" = s."id" AND h."workspaceId" = tenant AND h."projectId" = s."projectId"
    JOIN "Project" p ON p."id" = s."projectId" AND p."workspaceId" = tenant
    JOIN "Workspace" w ON w."id" = tenant
    JOIN "WorkspaceMember" m ON m."workspaceId" = tenant AND m."userId" = actor
    JOIN "User" u ON u."id" = actor
    WHERE o."id" = job AND o."workspaceId" = tenant AND o."projectId" = s."projectId"
      AND s."actorId" = actor AND s."workspaceId" = tenant AND (project IS NULL OR p."id" = project)
      AND j."state" = 'RUNNING' AND j."leaseUntil" > statement_timestamp() AND NOT j."cancelRequested"
      AND (NOT s."paused" OR o."trigger" = 'manual')
      AND (s."purpose" = 'TESTING' AND j."source" = 'SCHEDULED' OR s."purpose" = 'MONITOR' AND j."source" = 'MONITORING'
        AND h."id" IS NOT NULL AND h."archivedAt" IS NULL AND NOT coalesce(h."maintenanceFrom" <= statement_timestamp() AND h."maintenanceTo" > statement_timestamp(), false))
      AND m."role" IN ('OWNER','EDITOR') AND (NOT s."allowWrites" OR m."role" = 'OWNER')
      AND (w."type" <> 'PERSONAL' OR (actor = tenant AND m."role" = 'OWNER'))
      AND u."emailVerifiedAt" IS NOT NULL AND (u."passwordHash" IS NOT NULL OR u."googleSubject" IS NOT NULL)
      AND CASE s."targetKind"
        WHEN 'requests' THEN (s."purpose" = 'MONITOR' AND h."standalone" IS NOT NULL)
          OR EXISTS (SELECT 1 FROM "SavedRequest" r WHERE r."id" = s."targetId" AND r."projectId" = p."id")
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
COMMIT;
