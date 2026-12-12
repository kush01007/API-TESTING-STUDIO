-- Creates tenant membership and moves each owned project into its owner's personal workspace.
BEGIN;

CREATE TYPE "WorkspaceType" AS ENUM ('PERSONAL', 'TEAM');
CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER', 'EDITOR', 'VIEWER');
CREATE TYPE "WorkspaceInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'CANCELLED');

CREATE TABLE "Workspace" (
    "id" UUID PRIMARY KEY,
    "name" VARCHAR(100) NOT NULL,
    "type" "WorkspaceType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "WorkspaceMember" (
    "workspaceId" UUID NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "role" "WorkspaceRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("workspaceId", "userId")
);
CREATE INDEX "WorkspaceMember_userId_idx" ON "WorkspaceMember"("userId");
CREATE UNIQUE INDEX "WorkspaceMember_single_owner" ON "WorkspaceMember"("workspaceId") WHERE "role" = 'OWNER';

CREATE TABLE "WorkspaceInvitation" (
    "id" UUID PRIMARY KEY,
    "workspaceId" UUID NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "email" VARCHAR(320) NOT NULL,
    "role" "WorkspaceRole" NOT NULL CHECK ("role" IN ('EDITOR', 'VIEWER')),
    "invitedById" UUID REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "tokenHash" CHAR(64) NOT NULL,
    "status" "WorkspaceInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "WorkspaceInvitation_tokenHash_key" ON "WorkspaceInvitation"("tokenHash");
CREATE UNIQUE INDEX "WorkspaceInvitation_one_pending_address" ON "WorkspaceInvitation"("workspaceId", "email") WHERE "status" = 'PENDING';
CREATE INDEX "WorkspaceInvitation_workspaceId_status_createdAt_idx" ON "WorkspaceInvitation"("workspaceId", "status", "createdAt");

CREATE TABLE "WorkspaceActivity" (
    "id" UUID PRIMARY KEY,
    "workspaceId" UUID NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "actorId" UUID REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "action" VARCHAR(24) NOT NULL,
    "resourceType" VARCHAR(24) NOT NULL,
    "resourceId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "WorkspaceActivity_workspaceId_createdAt_id_idx" ON "WorkspaceActivity"("workspaceId", "createdAt", "id");

-- The personal workspace ID is deterministic. The membership remains the authorization source.
INSERT INTO "Workspace" ("id", "name", "type", "updatedAt")
SELECT "id", 'Personal workspace', 'PERSONAL', CURRENT_TIMESTAMP FROM "User";
INSERT INTO "WorkspaceMember" ("workspaceId", "userId", "role")
SELECT "id", "id", 'OWNER' FROM "User";

ALTER TABLE "Project" ADD COLUMN "workspaceId" UUID;
UPDATE "Project" SET "workspaceId" = "ownerId" WHERE "ownerId" IS NOT NULL;
ALTER TABLE "Project" ADD CONSTRAINT "Project_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
DROP INDEX "Project_ownerId_name_idx";
ALTER TABLE "Project" DROP COLUMN "ownerId";
CREATE INDEX "Project_workspaceId_name_idx" ON "Project"("workspaceId", "name");

COMMIT;
