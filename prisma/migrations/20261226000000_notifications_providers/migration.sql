-- Purpose: Persist workspace notifications and create delivery jobs in the originating transaction.
BEGIN;
ALTER TABLE "WorkspaceAi" ADD COLUMN provider VARCHAR(16) NOT NULL DEFAULT 'openrouter' CHECK (provider IN ('openrouter','sandbase'));
-- CreateTable
CREATE TABLE "NotificationEvent" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "projectId" UUID,
    "resourceId" UUID,
    "historyId" UUID,
    "identity" VARCHAR(160) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "severity" VARCHAR(12) NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "description" VARCHAR(250) NOT NULL,
    "streak" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationEvent_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "NotificationInbox" (
    "eventId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "readAt" TIMESTAMPTZ(3),

    CONSTRAINT "NotificationInbox_pkey" PRIMARY KEY ("eventId","userId")
);
-- CreateTable
CREATE TABLE "NotificationPreference" (
    "workspaceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT false,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
    "quietFrom" INTEGER,
    "quietTo" INTEGER,
    "snoozeUntil" TIMESTAMPTZ(3),

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("workspaceId","userId")
);
-- CreateTable
CREATE TABLE "AlertChannel" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "secret" JSONB,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "AlertChannel_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "AlertRule" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "projectId" UUID,
    "resourceId" UUID,
    "name" VARCHAR(100) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "kinds" TEXT[],
    "severity" VARCHAR(12) NOT NULL,
    "threshold" INTEGER NOT NULL DEFAULT 1,
    "cooldown" INTEGER NOT NULL DEFAULT 30,
    "recovery" BOOLEAN NOT NULL DEFAULT true,
    "mutedUntil" TIMESTAMPTZ(3),
    "channelIds" UUID[],
    "lastSent" TIMESTAMPTZ(3),
    "lastEvent" TIMESTAMPTZ(3),
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "AlertRule_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "AlertDelivery" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "ruleId" UUID,
    "ruleRevision" INTEGER,
    "channelRevision" INTEGER NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "dueAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "token" UUID,
    "reason" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlertDelivery_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE INDEX "NotificationEvent_workspaceId_createdAt_id_idx" ON "NotificationEvent"("workspaceId", "createdAt", "id");
-- CreateIndex
CREATE INDEX "NotificationEvent_createdAt_idx" ON "NotificationEvent"("createdAt");
-- CreateIndex
CREATE UNIQUE INDEX "NotificationEvent_workspaceId_identity_key" ON "NotificationEvent"("workspaceId", "identity");
-- CreateIndex
CREATE INDEX "NotificationInbox_userId_readAt_idx" ON "NotificationInbox"("userId", "readAt");
-- CreateIndex
CREATE INDEX "AlertChannel_workspaceId_idx" ON "AlertChannel"("workspaceId");
-- CreateIndex
CREATE INDEX "AlertRule_workspaceId_enabled_idx" ON "AlertRule"("workspaceId", "enabled");
-- CreateIndex
CREATE INDEX "AlertDelivery_state_dueAt_idx" ON "AlertDelivery"("state", "dueAt");
-- CreateIndex
CREATE INDEX "AlertDelivery_workspaceId_createdAt_id_idx" ON "AlertDelivery"("workspaceId", "createdAt", "id");
-- CreateIndex
CREATE UNIQUE INDEX "AlertDelivery_eventId_channelId_key" ON "AlertDelivery"("eventId", "channelId");
-- AddForeignKey
ALTER TABLE "NotificationInbox" ADD CONSTRAINT "NotificationInbox_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "NotificationEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "AlertDelivery" ADD CONSTRAINT "AlertDelivery_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "NotificationEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationEvent" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON DELETE CASCADE;
ALTER TABLE "NotificationInbox" ADD FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;
ALTER TABLE "NotificationPreference" ADD FOREIGN KEY ("workspaceId","userId") REFERENCES "WorkspaceMember"("workspaceId","userId") ON DELETE CASCADE;
ALTER TABLE "AlertChannel" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON DELETE CASCADE;
ALTER TABLE "AlertRule" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace"(id) ON DELETE CASCADE;
CREATE INDEX "AlertDelivery_lease_idx" ON "AlertDelivery"("leaseUntil") WHERE state='Sending';
CREATE INDEX "NotificationEvent_resource_idx" ON "NotificationEvent"("workspaceId","resourceId",kind,"createdAt" DESC);

CREATE FUNCTION studio_alert_allowed(pref "NotificationPreference", severity TEXT, moment TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE localminute INT;
BEGIN
  IF pref.enabled IS FALSE OR pref."snoozeUntil" > moment THEN RETURN false; END IF;
  IF severity='critical' OR pref."quietFrom" IS NULL OR pref."quietTo" IS NULL THEN RETURN true; END IF;
  localminute := extract(hour FROM moment AT TIME ZONE pref.timezone)*60 + extract(minute FROM moment AT TIME ZONE pref.timezone);
  RETURN NOT (CASE WHEN pref."quietFrom" < pref."quietTo"
    THEN localminute >= pref."quietFrom" AND localminute < pref."quietTo"
    ELSE localminute >= pref."quietFrom" OR localminute < pref."quietTo" END);
END $$;

CREATE FUNCTION studio_alert(tenant UUID, project UUID, resource UUID, evidence UUID, eventkey TEXT,
  category TEXT, level TEXT, subject TEXT, detail TEXT, failures INT DEFAULT 1)
RETURNS UUID LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE event_id UUID; rule "AlertRule"; channel "AlertChannel"; pref "NotificationPreference"; suppression TEXT;
  moment TIMESTAMPTZ := clock_timestamp(); eligible BOOLEAN;
BEGIN
  IF tenant IS NULL OR (project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Project" WHERE id=project AND "workspaceId"=tenant)) THEN RETURN NULL; END IF;
  INSERT INTO "NotificationEvent"(id,"workspaceId","projectId","resourceId","historyId",identity,kind,severity,title,description,streak,"createdAt")
  VALUES(gen_random_uuid(),tenant,project,resource,evidence,eventkey,category,level,left(subject,150),left(detail,250),failures,moment)
  ON CONFLICT ("workspaceId",identity) DO NOTHING RETURNING id INTO event_id;
  IF event_id IS NULL THEN RETURN NULL; END IF;
  INSERT INTO "NotificationInbox"("eventId","userId")
    SELECT event_id,m."userId" FROM "WorkspaceMember" m LEFT JOIN "NotificationPreference" p USING ("workspaceId","userId")
    WHERE m."workspaceId"=tenant AND (category NOT IN ('invitation','membership','quota') OR m.role='OWNER' OR m."userId"=resource)
      AND studio_alert_allowed(p,level,moment);
  FOR rule IN SELECT * FROM "AlertRule" r WHERE r."workspaceId"=tenant AND r.enabled
    AND (r."projectId" IS NULL OR r."projectId"=project) AND (r."resourceId" IS NULL OR r."resourceId"=resource)
    AND (category=ANY(r.kinds) OR (category='recovery' AND r.recovery AND 'downtime'=ANY(r.kinds)))
    AND (category<>'recovery' OR r.recovery)
    AND (category='recovery' OR array_position(ARRAY['info','warning','critical'],level)>=array_position(ARRAY['info','warning','critical'],r.severity))
    AND (category NOT IN ('failure','scheduled','workflow','regression','repeated') OR failures>=r.threshold)
    ORDER BY r.id FOR UPDATE
  LOOP
    suppression := CASE WHEN rule."mutedUntil">moment THEN 'Rule muted'
      WHEN category<>'recovery' AND rule."lastSent"+make_interval(mins=>rule.cooldown)>moment THEN 'Cooldown active'
      WHEN NOT EXISTS (SELECT 1 FROM "WorkspaceMember" WHERE "workspaceId"=tenant AND "userId"=rule."ownerId" AND role='OWNER') THEN 'Owner access changed'
      WHEN EXISTS (SELECT 1 FROM "HealthMonitor" WHERE id=resource AND "workspaceId"=tenant AND "maintenanceFrom"<=moment AND "maintenanceTo">moment) THEN 'Maintenance window' END;
    eligible := false;
    FOR channel IN SELECT * FROM "AlertChannel" WHERE "workspaceId"=tenant AND id=ANY(rule."channelIds") ORDER BY id LOOP
      SELECT * INTO pref FROM "NotificationPreference" WHERE "workspaceId"=tenant AND "userId"=channel."ownerId";
      IF suppression IS NULL AND channel.enabled AND studio_alert_allowed(pref,level,moment)
        AND (channel.kind<>'email' OR pref.email IS TRUE) THEN
        INSERT INTO "AlertDelivery"(id,"workspaceId","eventId","channelId","ruleId","ruleRevision","channelRevision",label,state)
        VALUES(gen_random_uuid(),tenant,event_id,channel.id,rule.id,rule.revision,channel.revision,channel.name,'Pending')
        ON CONFLICT ("eventId","channelId") DO NOTHING;
        eligible := true;
      ELSE
        INSERT INTO "AlertDelivery"(id,"workspaceId","eventId","channelId","ruleId","ruleRevision","channelRevision",label,state,reason)
        VALUES(gen_random_uuid(),tenant,event_id,channel.id,rule.id,rule.revision,channel.revision,channel.name,'Suppressed',
          coalesce(suppression,CASE WHEN NOT channel.enabled THEN 'Destination disabled' ELSE 'Recipient preferences' END))
        ON CONFLICT ("eventId","channelId") DO NOTHING;
      END IF;
    END LOOP;
    UPDATE "AlertRule" SET "lastEvent"=moment,"lastSent"=CASE WHEN eligible AND category<>'recovery' THEN moment ELSE "lastSent" END WHERE id=rule.id;
  END LOOP;
  RETURN event_id;
END $$;

CREATE FUNCTION studio_alert_activity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM studio_alert(NEW."workspaceId",NULL,NEW."resourceId",NULL,'activity:'||NEW.id,
    CASE WHEN NEW."resourceType"='invitation' THEN 'invitation' ELSE 'membership' END,'info',
    CASE WHEN NEW."resourceType"='invitation' THEN 'Workspace invitation' ELSE 'Workspace membership' END,
    'Workspace activity: '||NEW.action||'.');
  RETURN NEW;
END $$;
CREATE TRIGGER studio_alert_activity AFTER INSERT ON "WorkspaceActivity" FOR EACH ROW
  WHEN (NEW."resourceType" IN ('invitation','member')) EXECUTE FUNCTION studio_alert_activity();

CREATE FUNCTION studio_alert_incident() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE entry RECORD;
BEGIN
  SELECT s."workspaceId",s."projectId",s.id,s.name,r."historyId" INTO entry FROM "HealthIncident" i
    JOIN "TestSchedule" s ON s.id=i."monitorId"
    LEFT JOIN "ScheduleRun" r ON r.id=CASE WHEN NEW.kind='OPENED' THEN i."openingCheckId" ELSE i."closingCheckId" END
    WHERE i.id=NEW."incidentId";
  IF FOUND THEN
    PERFORM studio_alert(entry."workspaceId",entry."projectId",entry.id,entry."historyId",'incident:'||NEW."incidentId"||':'||NEW.kind,
      CASE WHEN NEW.kind='OPENED' THEN 'downtime' ELSE 'recovery' END,CASE WHEN NEW.kind='OPENED' THEN 'critical' ELSE 'info' END,
      entry.name,CASE WHEN NEW.kind='OPENED' THEN 'Failure threshold reached. An outage is active.' ELSE 'The monitor reached its recovery threshold.' END);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_alert_incident AFTER INSERT ON "HealthEvent" FOR EACH ROW
  WHEN (NEW.kind IN ('OPENED','RECOVERED')) EXECUTE FUNCTION studio_alert_incident();

CREATE FUNCTION studio_alert_check() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE category TEXT; detail TEXT; level TEXT := 'warning'; failures INT := 1; previous TEXT; eventkey TEXT := 'check:'||NEW.id;
BEGIN
  IF NEW.purpose='MONITOR' THEN
    IF NEW."healthOutcome" IS NULL OR OLD."healthOutcome" IS NOT NULL THEN RETURN NEW; END IF;
    IF NEW."healthOutcome"='UNKNOWN' THEN category := 'blocked'; detail := 'Studio could not establish target availability.';
    ELSIF NEW."healthState"='DEGRADED' THEN
      SELECT "healthState" INTO previous FROM "ScheduleRun" WHERE "scheduleId"=NEW."scheduleId" AND id<>NEW.id
        AND "finishedAt" IS NOT NULL ORDER BY "intendedAt" DESC,id DESC LIMIT 1;
      IF previous IS DISTINCT FROM 'DEGRADED' THEN category := 'degraded'; detail := 'The monitor reported degraded health.'; END IF;
      IF previous IS DISTINCT FROM 'DEGRADED' AND NEW."responseMs" > (SELECT "latencyMs" FROM "HealthMonitor" WHERE id=NEW."scheduleId") THEN
        PERFORM studio_alert(NEW."workspaceId",NEW."projectId",NEW."scheduleId",NEW."historyId",eventkey||':latency','latency','warning',
          NEW."scheduleName",'Response time exceeded the configured threshold.');
      END IF;
    END IF;
    IF NEW."certificateExpiresAt" IS NOT NULL AND NEW."certificateExpiresAt" < now()+interval '14 days' THEN
      PERFORM studio_alert(NEW."workspaceId",NEW."projectId",NEW."scheduleId",NEW."historyId",
        'tls:'||NEW."scheduleId"||':'||extract(epoch FROM NEW."certificateExpiresAt"),'certificate','warning',NEW."scheduleName",
        'The verified HTTPS certificate expires within 14 days.');
    END IF;
  ELSIF NEW.state IN ('FAILED','ERROR','SKIPPED') AND (TG_OP='INSERT' OR OLD.state IN ('QUEUED','RUNNING')) THEN
    category := CASE WHEN NEW.state='FAILED' THEN 'scheduled' ELSE 'blocked' END;
    detail := CASE WHEN NEW.state='FAILED' THEN 'The scheduled execution failed.' ELSE 'The scheduled execution was blocked or unavailable.' END;
    IF NEW.state='FAILED' THEN
      SELECT coalesce(min(pos) FILTER (WHERE state<>'FAILED')-1,count(*)) INTO failures FROM (SELECT state,row_number() OVER (ORDER BY "finishedAt" DESC,id DESC) pos
        FROM "ScheduleRun" WHERE "scheduleId"=NEW."scheduleId" AND "finishedAt" IS NOT NULL ORDER BY "finishedAt" DESC,id DESC LIMIT 10) recent;
    END IF;
  END IF;
  IF category IS NOT NULL THEN
    PERFORM studio_alert(NEW."workspaceId",NEW."projectId",NEW."scheduleId",NEW."historyId",eventkey,category,level,NEW."scheduleName",detail,failures);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_alert_check AFTER UPDATE OF state,"healthOutcome" ON "ScheduleRun" FOR EACH ROW EXECUTE FUNCTION studio_alert_check();
CREATE TRIGGER studio_alert_skipped AFTER INSERT ON "ScheduleRun" FOR EACH ROW WHEN (NEW.state='SKIPPED' AND NEW.purpose='TESTING') EXECUTE FUNCTION studio_alert_check();

CREATE FUNCTION studio_alert_execution() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE tenant UUID; resource UUID; category TEXT; failures INT;
BEGIN
  IF NEW.source='MONITORING' OR NEW."parentRunId" IS NOT NULL THEN RETURN NEW; END IF;
  SELECT "workspaceId" INTO tenant FROM "Project" WHERE id=NEW."projectId";
  resource := coalesce(NEW."workflowId",NEW."baselineId",NEW."suiteId",NEW."requestId");
  category := CASE WHEN NEW.kind='WORKFLOW' THEN 'workflow' WHEN NEW.kind='REGRESSION' THEN 'regression' ELSE 'failure' END;
  SELECT coalesce(min(pos) FILTER (WHERE status NOT IN ('FAIL','ERROR'))-1,count(*)) INTO failures FROM
    (SELECT status,row_number() OVER (ORDER BY "startedAt" DESC,id DESC) pos FROM "TestRun" WHERE "projectId"=NEW."projectId"
      AND kind=NEW.kind AND source<>'MONITORING' AND "parentRunId" IS NULL AND coalesce("workflowId","baselineId","suiteId","requestId") IS NOT DISTINCT FROM resource
      ORDER BY "startedAt" DESC,id DESC LIMIT 10) recent;
  IF NEW.source<>'SCHEDULED' OR category IN ('workflow','regression') THEN
    PERFORM studio_alert(tenant,NEW."projectId",resource,NEW.id,'history:'||NEW.id,category,'warning',
      initcap(NEW.kind::text)||' execution', 'The execution failed. Review the retained evidence.',failures);
  END IF;
  IF failures>=2 THEN
    PERFORM studio_alert(tenant,NEW."projectId",resource,NEW.id,'repeat:'||NEW.id,'repeated','warning',
      initcap(NEW.kind::text)||' execution',failures||' consecutive execution failures.',failures);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_alert_execution AFTER INSERT ON "TestRun" FOR EACH ROW WHEN (NEW.status IN ('FAIL','ERROR')) EXECUTE FUNCTION studio_alert_execution();
COMMIT;
