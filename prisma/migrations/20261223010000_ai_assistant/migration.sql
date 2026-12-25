-- Store bounded private Assistant conversations and expiring generation claims.
BEGIN;
CREATE TABLE "AiConversation" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "actorId" UUID NOT NULL, "title" VARCHAR(100) NOT NULL, "version" INTEGER NOT NULL DEFAULT 0,
  "turns" JSONB NOT NULL, "pendingId" UUID, "pendingUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "AiConversation_scope_updated_idx" ON "AiConversation"("workspaceId","projectId","actorId","updatedAt","id");
COMMIT;
