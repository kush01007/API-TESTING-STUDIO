-- Add bounded coordination state without changing existing workspace or history records.
BEGIN;

CREATE TABLE "OutboundExecution" (
  "userId" UUID NOT NULL,
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "sessionId" UUID,
  "projectId" UUID,
  "leaseToken" UUID,
  "active" BOOLEAN NOT NULL DEFAULT false,
  "cancelled" BOOLEAN NOT NULL DEFAULT false,
  "hops" INTEGER NOT NULL DEFAULT 0 CHECK ("hops" >= 0),
  "deadlineAt" TIMESTAMPTZ(3) NOT NULL,
  "leaseUntil" TIMESTAMPTZ(3) NOT NULL,
  "retainUntil" TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY ("userId", "id")
);
CREATE INDEX "OutboundExecution_active_leaseUntil_idx" ON "OutboundExecution" ("active", "leaseUntil");
CREATE INDEX "OutboundExecution_retainUntil_idx" ON "OutboundExecution" ("retainUntil");

CREATE TABLE "OutboundRate" (
  "window" BIGINT NOT NULL,
  "key" TEXT NOT NULL,
  "used" INTEGER NOT NULL CHECK ("used" > 0),
  PRIMARY KEY ("window", "key")
);
CREATE TABLE "OutboundSuspension" (
  "scope" TEXT NOT NULL CHECK ("scope" IN ('global', 'account', 'workspace')),
  "subject" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("scope", "subject")
);
CREATE TABLE "OutboundControlEvent" (
  "id" BIGSERIAL PRIMARY KEY,
  "scope" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "action" TEXT NOT NULL CHECK ("action" IN ('suspend', 'restore')),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION studio_outbound_authorized(actor UUID, tenant UUID, session UUID, project UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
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
$$;

-- Called with the outbound transaction lock held. All dimensions are consumed together.
CREATE FUNCTION studio_outbound_debit(slot BIGINT, keys TEXT[], ceilings INTEGER[])
RETURNS BOOLEAN LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(keys, ceilings) AS b(k, ceiling)
    LEFT JOIN "OutboundRate" r ON r."window" = slot AND r."key" = b.k
    WHERE COALESCE(r."used", 0) >= b.ceiling
  ) THEN RETURN false; END IF;
  INSERT INTO "OutboundRate" ("window", "key", "used")
    SELECT slot, k, 1 FROM unnest(keys) AS b(k)
    ON CONFLICT ("window", "key") DO UPDATE SET "used" = "OutboundRate"."used" + 1;
  RETURN true;
END
$$;

CREATE FUNCTION studio_outbound_cleanup()
RETURNS VOID LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM "OutboundExecution" e WHERE (e."userId", e."id") IN
    (SELECT "userId", "id" FROM "OutboundExecution" WHERE "retainUntil" < clock_timestamp() ORDER BY "retainUntil" LIMIT 4096);
  DELETE FROM "OutboundRate" r WHERE (r."window", r."key") IN
    (SELECT "window", "key" FROM "OutboundRate" WHERE "window" < floor(extract(epoch FROM clock_timestamp()) / 60) - 2
      ORDER BY "window" LIMIT 4096);
END
$$;

CREATE FUNCTION studio_outbound_start(actor UUID, tenant UUID, session UUID, execution UUID, token UUID,
  concurrent_limits INTEGER[], rate_limits INTEGER[], run_ms INTEGER, retention_hours INTEGER)
RETURNS TEXT LANGUAGE plpgsql SET search_path = pg_catalog, public SET lock_timeout = '1500ms' AS $$
DECLARE
  t TIMESTAMPTZ;
  slot BIGINT;
  previous "OutboundExecution"%ROWTYPE;
  counts INTEGER[];
BEGIN
  -- The global bucket is shared by every instance. This lock covers only short accounting statements.
  PERFORM pg_advisory_xact_lock(742601, 1);
  t := clock_timestamp();
  IF NOT studio_outbound_authorized(actor, tenant, session, NULL) THEN RETURN 'revoked'; END IF;
  SELECT * INTO previous FROM "OutboundExecution" WHERE "userId" = actor AND "id" = execution;
  IF FOUND AND previous."retainUntil" > t THEN
    IF previous."workspaceId" = tenant AND previous."cancelled" THEN RETURN 'cancelled'; END IF;
    RETURN 'duplicate';
  END IF;
  SELECT ARRAY[count(*)::integer, count(*) FILTER (WHERE "userId" = actor)::integer,
    count(*) FILTER (WHERE "workspaceId" = tenant)::integer] INTO counts
    FROM "OutboundExecution" WHERE "active" AND "leaseUntil" > t;
  IF counts[1] >= concurrent_limits[1] OR counts[2] >= concurrent_limits[2] OR counts[3] >= concurrent_limits[3] THEN RETURN 'concurrency'; END IF;
  slot := floor(extract(epoch FROM t) / 60);
  IF NOT studio_outbound_debit(slot, ARRAY['start:global', 'start:account:' || actor, 'start:workspace:' || tenant], rate_limits)
    THEN RETURN 'rate'; END IF;
  IF (SELECT "used" % 16 = 1 FROM "OutboundRate" WHERE "window" = slot AND "key" = 'start:global')
    THEN PERFORM studio_outbound_cleanup(); END IF;
  INSERT INTO "OutboundExecution" ("userId", "id", "workspaceId", "sessionId", "leaseToken", "active", "deadlineAt", "leaseUntil", "retainUntil")
    VALUES (actor, execution, tenant, session, token, true, t + run_ms * interval '1 millisecond',
      t + least(run_ms, 12000) * interval '1 millisecond', t + make_interval(hours => retention_hours))
  ON CONFLICT ("userId", "id") DO UPDATE SET "workspaceId" = excluded."workspaceId", "sessionId" = excluded."sessionId",
    "projectId" = NULL, "leaseToken" = excluded."leaseToken", "active" = true, "cancelled" = false, "hops" = 0,
    "deadlineAt" = excluded."deadlineAt", "leaseUntil" = excluded."leaseUntil", "retainUntil" = excluded."retainUntil";
  RETURN 'ok';
END
$$;

CREATE FUNCTION studio_outbound_hop(actor UUID, execution UUID, token UUID, project UUID,
  destination TEXT, address INET, ceilings INTEGER[], hop_limit INTEGER)
RETURNS TEXT LANGUAGE plpgsql SET search_path = pg_catalog, public SET lock_timeout = '1500ms' AS $$
DECLARE
  t TIMESTAMPTZ;
  slot BIGINT;
  lease "OutboundExecution"%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(742601, 1);
  t := clock_timestamp();
  SELECT * INTO lease FROM "OutboundExecution" WHERE "userId" = actor AND "id" = execution FOR UPDATE;
  IF NOT FOUND OR lease."leaseToken" IS DISTINCT FROM token OR NOT lease."active" OR lease."leaseUntil" <= t THEN RETURN 'expired'; END IF;
  IF lease."cancelled" THEN RETURN 'cancelled'; END IF;
  IF (lease."projectId" IS NOT NULL AND lease."projectId" <> project) OR
    NOT studio_outbound_authorized(actor, lease."workspaceId", lease."sessionId", project) THEN RETURN 'revoked'; END IF;
  slot := floor(extract(epoch FROM t) / 60);
  IF address IS NULL THEN
    IF lease."hops" >= hop_limit THEN RETURN 'budget'; END IF;
    IF NOT studio_outbound_debit(slot, ARRAY['hop:global', 'hop:account:' || actor, 'hop:workspace:' || lease."workspaceId",
      'hop:host:' || destination], ceilings) THEN RETURN 'rate'; END IF;
    UPDATE "OutboundExecution" SET "projectId" = project, "hops" = "hops" + 1 WHERE "userId" = actor AND "id" = execution;
  ELSE
    IF NOT studio_outbound_debit(slot, ARRAY['hop:address:' || host(address)], ARRAY[ceilings[4]]) THEN RETURN 'rate'; END IF;
  END IF;
  RETURN 'ok';
END
$$;

CREATE FUNCTION studio_outbound_renew(actor UUID, execution UUID, token UUID)
RETURNS TEXT LANGUAGE plpgsql SET search_path = pg_catalog, public SET lock_timeout = '1500ms' AS $$
DECLARE
  t TIMESTAMPTZ;
  lease "OutboundExecution"%ROWTYPE;
BEGIN
  SELECT * INTO lease FROM "OutboundExecution" WHERE "userId" = actor AND "id" = execution FOR UPDATE;
  t := clock_timestamp();
  IF NOT FOUND OR lease."leaseToken" IS DISTINCT FROM token OR NOT lease."active" OR lease."leaseUntil" <= t THEN RETURN 'expired'; END IF;
  IF lease."cancelled" THEN RETURN 'cancelled'; END IF;
  IF NOT studio_outbound_authorized(actor, lease."workspaceId", lease."sessionId", lease."projectId") THEN RETURN 'revoked'; END IF;
  UPDATE "OutboundExecution" SET "leaseUntil" = least("deadlineAt", t + interval '12 seconds')
    WHERE "userId" = actor AND "id" = execution;
  RETURN 'ok';
END
$$;

CREATE FUNCTION studio_outbound_cancel(actor UUID, tenant UUID, execution UUID)
RETURNS TEXT LANGUAGE plpgsql SET search_path = pg_catalog, public SET lock_timeout = '1500ms' AS $$
DECLARE
  t TIMESTAMPTZ;
  lease "OutboundExecution"%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(742601, 1);
  t := clock_timestamp();
  SELECT * INTO lease FROM "OutboundExecution" WHERE "userId" = actor AND "id" = execution FOR UPDATE;
  IF FOUND THEN
    IF lease."workspaceId" <> tenant THEN RETURN 'unknown'; END IF;
    IF lease."active" THEN
      UPDATE "OutboundExecution" SET "cancelled" = true WHERE "userId" = actor AND "id" = execution;
    END IF;
    RETURN 'ok';
  END IF;
  -- Cancellation may arrive while the original request loads workspace data.
  IF NOT studio_outbound_debit(floor(extract(epoch FROM t) / 60)::bigint,
    ARRAY['cancel:global', 'cancel:account:' || actor], ARRAY[1200, 30]) THEN RETURN 'rate'; END IF;
  INSERT INTO "OutboundExecution" ("userId", "id", "workspaceId", "cancelled", "deadlineAt", "leaseUntil", "retainUntil")
    VALUES (actor, execution, tenant, true, t, t, t + interval '60 seconds');
  RETURN 'ok';
END
$$;

COMMIT;
