-- Extend the existing automation models without rewriting stored definitions or evidence.
ALTER TYPE "RunKind" ADD VALUE 'REGRESSION';
ALTER TYPE "ResultStatus" ADD VALUE 'CANCELLED';
ALTER TABLE "Session" ADD COLUMN "userAgent" VARCHAR(256);
ALTER TABLE "TestSuite" ADD COLUMN "requestId" UUID, ADD COLUMN "generation" JSONB;
ALTER TABLE "TestSuite" ADD CONSTRAINT "TestSuite_requestId_fkey"
  FOREIGN KEY ("requestId") REFERENCES "SavedRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "TestSuite_requestId_idx" ON "TestSuite"("requestId");
ALTER TABLE "RegressionBaseline" ADD COLUMN "name" VARCHAR(100) NOT NULL DEFAULT 'Baseline', ADD COLUMN "options" JSONB;
DROP INDEX "RegressionBaseline_requestId_fingerprint_key";
CREATE INDEX "RegressionBaseline_requestId_fingerprint_idx" ON "RegressionBaseline"("requestId", "fingerprint");
ALTER TABLE "TestRun" ADD COLUMN "baselineId" UUID, ADD COLUMN "definitionRevision" VARCHAR(32), ADD COLUMN "evidence" JSONB;
ALTER TABLE "TestRun" ADD CONSTRAINT "TestRun_baselineId_fkey"
  FOREIGN KEY ("baselineId") REFERENCES "RegressionBaseline"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "TestRun_baselineId_startedAt_idx" ON "TestRun"("baselineId", "startedAt");
