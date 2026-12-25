-- Add isolated AI settings, usage reservations, and sanitized generation drafts.
BEGIN;
CREATE TABLE "WorkspaceAi" (
  "workspaceId" UUID PRIMARY KEY REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "enabled" BOOLEAN NOT NULL DEFAULT false, "allowEditors" BOOLEAN NOT NULL DEFAULT false,
  "zeroRetention" BOOLEAN NOT NULL DEFAULT false, "model" VARCHAR(150), "encryptedKey" JSONB,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "AiUsage" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL, "actorId" UUID NOT NULL, "model" VARCHAR(150) NOT NULL,
  "keyMode" VARCHAR(12) NOT NULL, "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL, "state" VARCHAR(12) NOT NULL, "tokens" INTEGER, "microdollars" INTEGER NOT NULL
);
CREATE INDEX "AiUsage_openedAt_idx" ON "AiUsage"("openedAt");
CREATE INDEX "AiUsage_workspaceId_openedAt_idx" ON "AiUsage"("workspaceId","openedAt");
CREATE INDEX "AiUsage_actorId_openedAt_idx" ON "AiUsage"("actorId","openedAt");
CREATE TABLE "AiDraft" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL, "projectId" UUID NOT NULL, "actorId" UUID NOT NULL,
  "model" VARCHAR(150) NOT NULL, "source" VARCHAR(25) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, "draft" JSONB NOT NULL
);
CREATE INDEX "AiDraft_workspaceId_projectId_actorId_createdAt_idx" ON "AiDraft"("workspaceId","projectId","actorId","createdAt");
COMMIT;
