-- Extend the existing run and result history while preserving older evidence.
ALTER TYPE "RunKind" ADD VALUE 'CASE';
ALTER TYPE "RunKind" ADD VALUE 'ASSERTION';

ALTER TABLE "TestRun"
    ADD COLUMN "configurationDigest" VARCHAR(64),
    ADD COLUMN "requestId" UUID,
    ADD COLUMN "actorId" UUID,
    ADD COLUMN "executionKey" UUID,
    ADD COLUMN "parentRunId" UUID,
    ADD COLUMN "name" VARCHAR(100),
    ADD COLUMN "environmentName" VARCHAR(100),
    ADD COLUMN "environmentRevision" VARCHAR(32),
    ADD COLUMN "method" "HttpMethod",
    ADD COLUMN "target" VARCHAR(4096),
    ADD COLUMN "httpStatus" INTEGER,
    ADD COLUMN "responseDurationMs" DOUBLE PRECISION,
    ADD COLUMN "caseCount" INTEGER,
    ADD COLUMN "assertionCount" INTEGER,
    ADD COLUMN "assertionsPassed" INTEGER,
    ADD COLUMN "regressionDetected" BOOLEAN,
    ADD COLUMN "replay" JSONB,
    ADD COLUMN "replayUnavailable" VARCHAR(200);

ALTER TABLE "TestResult" ADD COLUMN "responseDurationMs" DOUBLE PRECISION;

CREATE INDEX "TestRun_projectId_durationMs_id_idx" ON "TestRun"("projectId", "durationMs", "id");
CREATE INDEX "TestRun_projectId_kind_startedAt_idx" ON "TestRun"("projectId", "kind", "startedAt");
CREATE INDEX "TestRun_projectId_status_startedAt_idx" ON "TestRun"("projectId", "status", "startedAt");
CREATE INDEX "TestRun_requestId_idx" ON "TestRun"("requestId");
CREATE UNIQUE INDEX "TestRun_actorId_executionKey_key" ON "TestRun"("actorId", "executionKey");

ALTER TABLE "TestRun"
    ADD CONSTRAINT "TestRun_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "SavedRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "TestRun_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
