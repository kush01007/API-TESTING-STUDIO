-- Allow a worker assigned to a workspace to advertise readiness only for that workspace.
BEGIN;
ALTER TABLE "CiWorker" ADD COLUMN "workspaceId" UUID;
CREATE INDEX "CiWorker_workspaceId_readyUntil_idx" ON "CiWorker" ("workspaceId", "readyUntil");
COMMIT;
