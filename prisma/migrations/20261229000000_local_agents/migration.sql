-- Purpose: Add private device registration and short-lived encrypted local execution leases.
BEGIN;
ALTER TABLE "TestSchedule" ADD COLUMN "localDeviceId" UUID;
ALTER TABLE "TestRun" ADD COLUMN "localDeviceId" UUID, ADD COLUMN "localDeviceName" VARCHAR(100);
CREATE TABLE "LocalPairing" (
  id UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  digest VARCHAR(64) NOT NULL UNIQUE, name VARCHAR(100), platform VARCHAR(16), version VARCHAR(20),
  proof VARCHAR(64), credential JSONB, "replacesId" UUID, "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "LocalPairing_userId_expiresAt_idx" ON "LocalPairing"("userId","expiresAt");
CREATE INDEX "LocalPairing_expiresAt_idx" ON "LocalPairing"("expiresAt");
CREATE TABLE "LocalDevice" (
  id UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL, platform VARCHAR(16) NOT NULL, version VARCHAR(20) NOT NULL,
  digest VARCHAR(64) NOT NULL UNIQUE, credential JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "lastSeen" TIMESTAMPTZ(3), session UUID, permissions JSONB
);
CREATE INDEX "LocalDevice_userId_createdAt_idx" ON "LocalDevice"("userId","createdAt");
CREATE TABLE "LocalJob" (
  id UUID PRIMARY KEY, "deviceId" UUID NOT NULL REFERENCES "LocalDevice"(id) ON DELETE CASCADE,
  "projectId" UUID NOT NULL REFERENCES "Project"(id) ON DELETE CASCADE,
  "workspaceId" UUID NOT NULL, "userId" UUID NOT NULL, "executionId" UUID NOT NULL, "sessionId" UUID NOT NULL,
  source VARCHAR(12) NOT NULL, kind VARCHAR(12) NOT NULL, state VARCHAR(12) NOT NULL,
  payload JSONB, result JSONB, lease UUID, "leaseUntil" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "LocalJob_deviceId_state_createdAt_idx" ON "LocalJob"("deviceId",state,"createdAt");
CREATE INDEX "LocalJob_userId_workspaceId_executionId_idx" ON "LocalJob"("userId","workspaceId","executionId");
CREATE INDEX "LocalJob_expiresAt_idx" ON "LocalJob"("expiresAt");
COMMIT;
